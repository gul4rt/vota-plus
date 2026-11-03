# Vota+ — Arquitetura e funcionamento

Este documento explica como a aplicação funciona: visão geral, fluxo de uma
requisição, camadas, estratégia de caches, multi-casa, segurança e desempenho.

## 1. Visão geral

O Vota+ é uma aplicação web de página única servidor-simples:

- **Back-end:** Java puro (sem frameworks) com `com.sun.net.httpserver` (JDK) e
  Gson para JSON. Serve os arquivos estáticos de `web/` e expõe uma API REST
  pequena sob `/api/*`.
- **Front-end:** HTML, CSS e JavaScript puros (4 páginas), sem build nem
  dependências npm.
- **Banco:** SQLite via JDBC, com o schema vivendo exclusivamente no pacote `db`.
- **Fonte dos dados:** APIs públicas dos SAPLs das câmaras municipais (programa
  Interlegis do Senado). O Vota+ não altera esses dados — só os lê.

```
┌──────────────┐   fetch    ┌─────────────────────┐    HTTP     ┌───────────────┐
│  Navegador   │ ─────────> │  ServidorWeb (:8080)│ ──────────> │ APIs dos SAPLs│
│  web/*.html  │ <───────── │  rotas /api/*       │ <────────── │ (Interlegis)  │
│  app.js      │   JSON     │  estáticos + API    │    JSON     └───────────────┘
└──────────────┘            │                     │
                            │   ┌─────────────────┤
                            │   │ api/Sapls       │ 1 SaplClient por casa (LRU ≤ 3)
                            │   │ api/SaplClient  │ caches de parlamentares,
                            │   │                 │ autores, tipos e matérias
                            │   │ db/* (SQLite)   │ contas, sessões, seguidos,
                            │   │                 │ espelho de projetos
                            └───┴─────────────────┘
```

## 2. Pacotes e responsabilidades

| Pacote | Conteúdo | Regra |
|---|---|---|
| `com.camera.model` | `Vereador`, `Projeto`, `TipoProjeto`, `EventoAtuacao` | objetos de domínio, sem I/O |
| `com.camera.api` | `SaplClient` (HTTP+Gson, 1 instância por casa), `Sapls` (gerenciador com LRU) | **único lugar que fala HTTP** |
| `com.camera.db` | `Banco` (schema, migrations, carga de CSVs), `Usuarios`, `Seguidos`, `Timeline`, `Casas` | **único lugar que fala SQL** |
| `com.camera.server` | `ServidorWeb` | estáticos + rotas; nenhuma SQL nem HTTP de SAPL direto |
| `web/` | 4 páginas + `style.css` + `app.js` | sem framework; `app.js` é compartilhado com wiring condicional |

A isolação é proposital (mesmo espírito do restante do projeto): dá para trocar o
SGBD mexendo só em `db/`, ou a fonte de dados mexendo só em `api/`.

## 3. Fluxo de uma consulta (exemplo: ver os projetos de um vereador)

1. Usuário busca por nome → `GET /api/vereadores?nome=angelo`.
2. O servidor resolve a **casa ativa** (a casa do usuário logado, ou a padrão) e
   pega o `SaplClient` dela em `Sapls.cliente(casaId)`.
3. O cliente retorna do cache de parlamentares os que casam com o termo
   (na 1ª vez, baixa todas as páginas do endpoint, 100 por página).
4. Usuário clica num vereador → o front faz `GET /api/vereador?id=` e
   `GET /api/projetos?id=` **em paralelo**.
5. `vereador`: detalhes (foto/e-mail/telefone/biografia) vêm do cache do
   parlamentar; partido e mandato vêm do cache de `filiacao`/`mandato`
   (2 requisições só na primeira vez).
6. `projetos`: o cliente garante o cache de matérias (baixa uma vez, depois
   filtra por autor localmente — a API do SAPL não filtra por autor) e devolve
   em milissegundos.
7. O front renderiza o cabeçalho do vereador e a linha do tempo de projetos.

## 4. Camadas de cache (a parte mais importante do desenho)

| Camada | Onde | O quê | Duração | Para quê |
|---|---|---|---|---|
| Cache de materiais SAPL | RAM (`SaplClient`) | parlamentares, autores, tipos, matérias, partido/mandato | enquanto o servidor rodar (matérias: TTL 30 min) | consultas e espelhos em milissegundos; educar com o servidor do SAPL (~60 requisições a cada meia hora em vez de milhares por minuto) |
| Stale-while-revalidate | RAM | cache vencido de matérias | até a recarga terminar | usuário nunca espera a recarga: responde com o cache velho e atualiza em background |
| Espelho persistente | SQLite | `projeto_local` + `vereador_local` dos seguidos | permanente (regenerável) | timeline instantânea e sobrevivente a restarts |

Detalhes que fizeram diferença (descobertas testadas na API, nov/2026):

- `tipo__in=<ids>` + `page_size=100` reduzem o download completo de ~4.800
  requisições para **~60**.
- O aquecimento acontece em **background no boot** (thread daemon): o site responde
  normalmente enquanto o cache enche.
- Página além do fim às vezes devolve **404** na API do SAPL — o carregador trata
  como fim da carga.
- Caches são **publicados só quando completos** (montados em variável local e
  atribuídos ao campo no fim), com carregadores `synchronized`: sem isso, uma
  requisição que chega durante o carregamento itera lista vazia (bug real, já
  corrigido e documentado).

## 5. Multi-casa: "cache segue o seguimento"

- A instalação tem uma **casa padrão** (Nova Friburgo), aquecida no boot e nunca
  removida da memória.
- No cadastro, o usuário escolhe a cidade entre as casas **com SAPL confirmado no
  ar** (coluna `Ativa` no `casas_legislativas.csv`, ~978 casas ativas de 1048
  sondadas; a sondagem é um GET que precisa retornar 200, com a URL normalizada —
  barra final duplicada derrubava 96% dos resultados).
- Outras casas ganham cliente + cache **só quando alguém segue um vereador delas**
  (ou no cadastro, em background). Consulta avulsa de casa sem cache roda no caminho
  lento e não vira cache permanente.
- Teto de memória: LRU de **3 casas vivas** (`api/Sapls`). Remover um cliente da
  memória não perde dado — o espelho dos seguidos está no SQLite, então a timeline
  nunca degrada; só a consulta avulsa volta ao caminho lento temporariamente.

## 6. Seguir um vereador e a timeline (pipeline assíncrono)

1. `POST /api/seguidos {id}` responde **rápido**: grava o `seguimento`
   (PK composta impede duplicar) e faz o espelho do vereador.
2. Em background, uma fila de um único thread (`executorEspelho`) busca os projetos
   do vereador no SAPL e faz UPSERT em `projeto_local` numa única transação.
3. A timeline lê **só do espelho** (`JOIN seguimento`, ordenação
   `data DESC NULLS LAST, ano DESC, numero DESC`, paginação de 20). Por isso ela
   abre instantaneamente independente do estado da API.
4. Deixar de seguir remove só o `seguimento`; o espelho fica (cache inofensivo e
   regenerável).

## 7. Conta e segurança

- Senha nunca é armazenada em claro: **PBKDF2-SHA256** com 100 mil iterações e salt
  aleatório de 16 bytes por usuário; comparação de hash em tempo constante
  (`MessageDigest.isEqual`).
- Sessão = token aleatório de 32 bytes no cookie `sessao`, com `HttpOnly;
  SameSite=Strict`; logout apaga a sessão no banco e o cookie no navegador.
- Validação de formato na rota antes de gravar (nome 3–40 caracteres, senha 6–100).
- Arquivos estáticos servidos com `Cache-Control: no-cache` (assets sem
  versionamento) e proteção de path traversal (`normalize` + verificação de que o
  caminho final continua dentro de `web/`).
- No front, todo dado que vem de fora é renderizado com `textContent`/`escapar()`
  — nenhum HTML de fonte externa é injetado.
- SQL parametrizado em 100% das consultas (sem concatenação de string).

## 8. Front-end

- **4 páginas:** `index.html` (apresentação), `consulta.html` (busca ↔ detalhe do
  vereador, com `?id=` abrindo direto o detalhe — usado pela seção Seguindo),
  `timeline.html` (feed editorial + sidebar "Seguindo", recolhível no mobile) e
  `sobre.html` (estática).
- **Tema claro/escuro** com CSS custom properties; preferência em `localStorage`,
  respeitando `prefers-color-scheme` na primeira visita; aplicado por script inline
  no `<head>` antes do render para não haver flash.
- `app.js` serve as 4 páginas: cada seção é guardada pela existência dos seus
  elementos (`if (el)`), porque um `addEventListener` em elemento ausente derruba o
  script inteiro (bug real que motivou um auditor automático de listeners).
- Extras: skeleton de carregamento, erros com "Tentar novamente", toasts, datas
  relativas ("há 3 dias") com data completa no tooltip, "voltar ao topo", copiar
  link do projeto no SAPL e botão "Perguntar à IA" (ChatGPT, Claude, Perplexity,
  Grok e Copilot via parâmetro de URL; Gemini não oferece `?q=`).

## 9. Desempenho — números medidos

| Operação | Sem otimizações | Atual |
|---|---|---|
| Consultar projetos de um vereador (cache frio) | minutos | ~60s uma vez, no aquecimento do boot |
| Consultar projetos (cache quente) | minutos (a cada consulta) | **~5–50 ms** |
| Detalhe do vereador (2ª visita) | ~1,8 s (2 chamadas) | **~6 ms** |
| Timeline | — | **~7 ms** (só SQLite) |
| Seguir vereador + espelho | minutos | resposta em ms + espelho em ~2 s |

## 10. Execução e implantação

Local (na raiz do projeto):

```bash
javac -encoding UTF-8 -cp "lib/*" -d bin $(find src -name "*.java")
java -cp "bin:lib/*" com.camera.server.ServidorWeb
```

Docker (build multi-stage: compila no JDK, imagem final só com JRE):

```bash
docker compose up --build
```

O `docker-compose.yml` monta o SQLite em volume nomeado e aponta
`VOTAPLUS_DB=/app/data/votaplus.db`, então contas e espelhos sobrevivem a rebuilds.

## 11. Qualidade

- Bateria de QA via curl (61 verificações, 02/11/2026): todas as rotas, validações
  de entrada, códigos 400/401/404/405/409, headers de cookie e cache, concorrência.
- Verificação padrão a cada mudança: `javac` limpo + `node --check web/app.js` +
  testes de rota com curl.
