# Vota+ — Modelagem do Banco de Dados

Documento de modelagem da atividade FIAP (Fase 3 / HackGov): MER, dicionário de
dados, normalização (1FN–3FN), modelo físico e DDL. O SGBD é **SQLite**, acessado
via JDBC pelo servidor Java.

## 1. Por que o banco existe

O Vota+ consulta dados públicos de SAPLs (Interlegis) — essa API é a **fonte da
verdade** para projetos e vereadores e não pode ser modificada. O banco existe para
guardar **dados gerados pelo usuário** (contas, sessões e seguimentos), que não
existem no SAPL, e para servir de **espelho local** (cache persistente) dos dados
usados na timeline.

Pensando em conceitos de banco: as tabelas `usuario`, `sessao` e `seguimento` são a
**fonte da verdade do aplicativo** (normalizadas); as tabelas `vereador_local`,
`projeto_local` e `casa_legislativa` funcionam como **materialized views** — cache
regenerável, atualizado apenas pelo sync com a API (coluna `atualizado_em` marca o
momento do sync) e nunca editado à mão.

## 2. MER (Modelo de Entidades e Relacionamentos)

### Entidades

```
USUARIO       (id PK, nome, senha_hash, salt, casa_id FK?, criado_em)
SESSAO        (id PK, token, usuario_id FK, criado_em)
CASA          (id PK, nome, uf, url_sapl, ativa)
VEREADOR      (id_sapl PK, casa_id FK, nome, nome_completo, partido, foto)
SEGUIMENTO    (usuario_id FK, vereador_sapl_id, criado_em)     ← entidade associativa
PROJETO       (id_sapl PK, tipo_sigla, numero, ano, data,
               ementa, em_tramitacao, autor_id, casa_id FK, atualizado_em)
```

### Relacionamentos e cardinalidades

| Relacionamento | Cardinalidade | Observação |
|---|---|---|
| CASA **tem** USUARIO | 1 : N | o usuário escolhe sua cidade no cadastro; opcional (sem casa = casa padrão da instalação) |
| CASA **tem** VEREADOR | 1 : N | cada vereador pertence a uma câmara |
| CASA **publica** PROJETO | 1 : N | matérias legislativas daquela câmara |
| USUARIO **segue** VEREADOR | N : N | resolvida pela entidade associativa SEGUIMENTO, com atributo próprio `criado_em`; PK composta `(usuario_id, vereador_sapl_id)` impede seguir o mesmo vereador duas vezes |
| VEREADOR **é autor de** PROJETO | 1 : N | `projeto_local.autor_id` guarda o id do parlamentar no SAPL |

Nota de integridade: `seguimento.vereador_sapl_id` e `projeto_local.autor_id`
referenciam o vereador **logicamente** (sem FK física para `vereador_local`), porque
o espelho de vereadores é preenchido sob demanda — um usuário pode seguir um
vereador cuja linha de espelho ainda não existe. A FK para `casa_legislativa` é
física (a tabela sempre está populada). `projeto_local.casa_id` é atributo direto
(e não derivável via autor) pelo mesmo motivo e para permitir a restrição
`UNIQUE (tipo_sigla, numero, ano, casa_id)` — a identificação natural de uma
matéria dentro da câmara.

### MER em notação crow's foot (resumo)

```
CASA ||------o{ USUARIO        (um usuário tem no máximo uma casa)
CASA ||------o{ VEREADOR
CASA ||------o{ PROJETO
USUARIO ||------o{ SESSAO
USUARIO }o——o{ VEREADOR   via SEGUIMENTO (associativa, com criado_em)
VEREADOR |o——o{ PROJETO   (autor_id, lógico)
```

## 3. Dicionário de dados

### usuario — contas do aplicativo (fonte da verdade)
| Coluna | Tipo | Restrições | Descrição |
|---|---|---|---|
| id | INTEGER | PK, AUTOINCREMENT | identificador |
| nome | TEXT | NOT NULL, UNIQUE | login do usuário (3–40 caracteres, validado na API) |
| senha_hash | TEXT | NOT NULL | hash PBKDF2-SHA256 (100k iterações); **nunca** a senha em claro |
| salt | TEXT | NOT NULL | salt aleatório de 16 bytes (hex) por usuário |
| casa_id | INTEGER | FK → casa_legislativa.id, opcional | cidade escolhida no cadastro; NULL = casa padrão |
| criado_em | TEXT | NOT NULL, DEFAULT datetime('now') | ISO-8601 UTC |

### sessao — autenticação por cookie (fonte da verdade)
| Coluna | Tipo | Restrições | Descrição |
|---|---|---|---|
| id | INTEGER | PK, AUTOINCREMENT | |
| token | TEXT | NOT NULL, UNIQUE | 32 bytes aleatórios (hex); vai no cookie `HttpOnly` |
| usuario_id | INTEGER | NOT NULL, FK → usuario.id | dono da sessão |
| criado_em | TEXT | NOT NULL, DEFAULT datetime('now') | |

### casa_legislativa — referência externa (CSV do Interlegis)
| Coluna | Tipo | Restrições | Descrição |
|---|---|---|---|
| id | INTEGER | PK, AUTOINCREMENT | |
| nome | TEXT | NOT NULL | município da câmara |
| uf | TEXT | NOT NULL | unidade federativa (2 letras) |
| url_sapl | TEXT | NOT NULL | URL base do SAPL da câmara |
| ativa | INTEGER | NOT NULL, DEFAULT 0 | 1 = SAPL confirmado no ar (sondagem); só ativas aparecem no menu |
| — | — | UNIQUE (nome, uf) | evita duplicar câmara homônima do mesmo estado |

### vereador_local — espelho de vereadores (sob demanda, ao seguir)
| Coluna | Tipo | Restrições | Descrição |
|---|---|---|---|
| id_sapl | INTEGER | PK | id do parlamentar na API do SAPL da casa |
| casa_id | INTEGER | NOT NULL, FK → casa_legislativa.id | câmara do vereador |
| nome | TEXT | NOT NULL | nome parlamentar |
| nome_completo | TEXT | NOT NULL | nome de registro |
| partido | TEXT | NULL | sigla extraída da filiação ativa |
| foto | TEXT | NULL | URL da foto no SAPL |

### seguimento — preferência persistida (fonte da verdade)
| Coluna | Tipo | Restrições | Descrição |
|---|---|---|---|
| usuario_id | INTEGER | NOT NULL, FK → usuario.id, PK | quem segue |
| vereador_sapl_id | INTEGER | NOT NULL, PK | quem é seguido (id do parlamentar) |
| criado_em | TEXT | NOT NULL, DEFAULT datetime('now') | |

### projeto_local — espelho de matérias legislativas (para a timeline)
| Coluna | Tipo | Restrições | Descrição |
|---|---|---|---|
| id_sapl | INTEGER | PK | id da matéria na API do SAPL |
| tipo_sigla | TEXT | NOT NULL | PLO, PLC, PDL, PRL, PEMLO |
| numero | INTEGER | NOT NULL | número da matéria no ano |
| ano | INTEGER | NOT NULL | ano de apresentação |
| data | TEXT | NULL | data de apresentação (ISO) |
| ementa | TEXT | NULL | texto da ementa |
| em_tramitacao | INTEGER | NOT NULL, DEFAULT 1 | 1 = em tramitação, 0 = finalizado |
| autor_id | INTEGER | NULL | id do parlamentar autor (referência lógica) |
| casa_id | INTEGER | NOT NULL, FK → casa_legislativa.id | câmara da matéria |
| atualizado_em | TEXT | NOT NULL, DEFAULT datetime('now') | marca o último sync com a API |
| — | — | UNIQUE (tipo_sigla, numero, ano, casa_id) | chave natural da matéria |

## 4. Normalização

**1FN — valores atômicos, sem grupos repetitivos.** Todas as colunas guardam um
valor único por linha (a ementa é um texto indivíduo; não há listas nem colunas
repetidas tipo `telefone1`/`telefone2`). Datas e timestamps em texto ISO.

**2FN — sem dependência parcial da chave.** As únicas chaves compostas são as
restrições UNIQUE e a PK de `seguimento`, cujo único atributo não-chave
(`criado_em`) descreve o fato "X segue Y naquele momento" — depende do par
completo, não de uma parte. Nas demais tabelas a PK é simples (`id_sapl`), então
não há do que suspeitar.

**3FN — sem dependências transitivas.** Fatos de vereador (nome, partido, foto)
ficam só em `vereador_local` — a timeline não copia nome de autor para cada
projeto, ela faz `JOIN` por `autor_id`. Fatos de casa (nome, uf, url) ficam só em
`casa_legislativa`. Fatos de usuário ficam só em `usuario`; `sessao` não repete
nada além da FK.

**Denormalização controlada (justificada):** `projeto_local.casa_id` poderia, em
teoria, ser derivado do autor (via `vereador_local`). Mantemos o atributo direto
porque (a) o espelho de vereadores é preenchido sob demanda e pode não existir
quando o projeto é espelhado; (b) a chave natural da matéria é
`(tipo_sigla, numero, ano, casa_id)`; e (c) as tabelas `*_local` são, por
concepção, materialized views — a "normalidade" delas é regenerável a qualquer
momento a partir da API, que é a fonte da verdade. O mesmo raciocínio vale para
`tipo_sigla` (texto) em vez de FK para uma tabela de tipos: os tipos não são dados
do aplicativo, variam por instalação do SAPL e só interessam como rótulo.

## 5. Modelo físico

- **SGBD:** SQLite 3 (arquivo único `votaplus.db`), driver `sqlite-jdbc`.
- Tipos: `INTEGER` para chaves, contadores e booleanos (0/1); `TEXT` para nomes,
  hashes, datas ISO e URLs.
- PKs `INTEGER PRIMARY KEY AUTOINCREMENT` (rowid).
- Integridade: `PRAGMA foreign_keys = ON` por conexão; FKs físicas onde a tabela
  referenciada é sempre populada; `UNIQUE` para login de usuário, token de sessão,
  casa homônima e chave natural de matéria.
- Auditoria: `criado_em` / `atualizado_em` com `DEFAULT datetime('now')`.
- Acesso: uma única conexão compartilhada, operações de escrita do app são curtas
  e serializadas; cargas grandes (CSV, espelho) em transação única.
- Migrations: versões antigas do arquivo são atualizadas no boot com
  `ALTER TABLE ... ADD COLUMN` idempotente (ex.: `usuario.casa_id`,
  `casa_legislativa.ativa`).

## 6. DDL (igual ao executado no boot, em `src/com/camera/db/Banco.java`)

```sql
CREATE TABLE IF NOT EXISTS usuario (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    nome       TEXT NOT NULL UNIQUE,
    senha_hash TEXT NOT NULL,
    salt       TEXT NOT NULL,
    casa_id    INTEGER REFERENCES casa_legislativa(id),
    criado_em  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessao (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    token      TEXT NOT NULL UNIQUE,
    usuario_id INTEGER NOT NULL REFERENCES usuario(id),
    criado_em  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS casa_legislativa (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    nome     TEXT NOT NULL,
    uf       TEXT NOT NULL,
    url_sapl TEXT NOT NULL,
    ativa    INTEGER NOT NULL DEFAULT 0,
    UNIQUE (nome, uf)
);

CREATE TABLE IF NOT EXISTS vereador_local (
    id_sapl       INTEGER PRIMARY KEY,
    casa_id       INTEGER NOT NULL REFERENCES casa_legislativa(id),
    nome          TEXT NOT NULL,
    nome_completo TEXT NOT NULL,
    partido       TEXT,
    foto          TEXT
);

CREATE TABLE IF NOT EXISTS seguimento (
    usuario_id       INTEGER NOT NULL REFERENCES usuario(id),
    vereador_sapl_id INTEGER NOT NULL,
    criado_em        TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (usuario_id, vereador_sapl_id)
);

CREATE TABLE IF NOT EXISTS projeto_local (
    id_sapl        INTEGER PRIMARY KEY,
    tipo_sigla     TEXT NOT NULL,
    numero         INTEGER NOT NULL,
    ano            INTEGER NOT NULL,
    data           TEXT,
    ementa         TEXT,
    em_tramitacao  INTEGER NOT NULL DEFAULT 1,
    autor_id       INTEGER,
    casa_id        INTEGER NOT NULL REFERENCES casa_legislativa(id),
    atualizado_em  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (tipo_sigla, numero, ano, casa_id)
);
```

Consultas representativas (usadas pela aplicação):

```sql
-- Timeline: projetos dos vereadores seguidos, mais recentes primeiro
SELECT p.id_sapl, p.tipo_sigla, p.numero, p.ano, p.data, p.ementa,
       p.em_tramitacao, p.autor_id, v.nome, v.foto
FROM projeto_local p
JOIN seguimento s ON s.vereador_sapl_id = p.autor_id
LEFT JOIN vereador_local v ON v.id_sapl = p.autor_id
WHERE s.usuario_id = ?
ORDER BY p.data DESC NULLS LAST, p.ano DESC, p.numero DESC
LIMIT ? OFFSET ?;

-- Espelho de projetos: idempotente por id, com atualização de sync
INSERT INTO projeto_local (id_sapl, tipo_sigla, numero, ano, data,
                           ementa, em_tramitacao, autor_id, casa_id)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id_sapl) DO UPDATE SET
    ementa = excluded.ementa,
    em_tramitacao = excluded.em_tramitacao,
    atualizado_em = datetime('now');
```
