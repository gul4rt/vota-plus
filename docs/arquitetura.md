# Vota+ — Arquitetura e funcionamento

Este documento explica como a aplicação funciona: visão geral, fluxo de uma
requisição, camadas, a estratégia de caches (o coração do desempenho),
multi-casa, sincronização do espelho, segurança e desempenho.

## 1. Visão geral

O Vota+ é uma aplicação web servidor-simples:

- **Back-end:** Java puro (sem frameworks) com `com.sun.net.httpserver` (JDK) e
  Gson para JSON. Serve os estáticos do build do front (`front/dist/`) e expõe
  uma API REST pequena sob `/api/*`.
- **Front-end:** React 18 construído com Vite (pasta `front/`, multi-página —
  4 entradas, sem roteador SPA e sem biblioteca de gráficos/estado; gráficos
  são SVG puros e o estado compartilhado usa contextos próprios). O `npm run
  build` gera `front/dist/`, que o `ServidorWeb` serve; em desenvolvimento,
  `npm run dev` dá hot-reload com proxy de `/api` para o servidor Java.
- **Banco:** SQLite via JDBC, com o schema vivendo exclusivamente no pacote `db`.
- **Fonte dos dados:** APIs públicas dos SAPLs das câmaras municipais (programa
  Interlegis do Senado). O Vota+ não altera esses dados — só os lê.

```
┌──────────────┐   fetch    ┌─────────────────────┐    HTTP     ┌───────────────┐
│  Navegador   │ ─────────> │  ServidorWeb (:8080)│ ──────────> │ APIs dos SAPLs│
│ front/dist   │ <───────── │  rotas /api/*       │ <────────── │ (Interlegis)  │
│  (React)     │   JSON     │  estáticos + API    │    JSON     └───────────────┘
└──────────────┘            │                     │
                            │   ┌─────────────────┤
                            │   │ api/Sapls       │ 1 SaplClient por casa (LRU ≤ 3)
                            │   │ api/SaplClient  │ caches de parlamentares,
                            │   │                 │ autores, tipos e matérias
                            │   │ server/Sincroni-│ daemon de sync incremental
                            │   │ zadorEspelho    │ (espelho dos seguidos, 15 min)
                            │   │ db/* (SQLite)   │ contas, sessões, seguidos,
                            │   │                 │ espelho de projetos
                            └───┴─────────────────┘
```

**Pools de threads do servidor** (nov/2026): a API roda num pool fixo de **4
threads** — o gargalo real é o SAPL, não o processamento; os **arquivos
estáticos têm pool próprio de 8**, via handler async no contexto `/` (o
`HttpContext` deste JDK não tem executor por contexto). Sem essa separação, uma
consulta fria (~30s de download) congelava o CSS/JS de quem só estava lendo a
home. Além deles: o pool do request-handling, o `executorEspelho` (fila de um
thread só para o espelho do follow) e a daemon `sync-espelho`.

## 2. Pacotes e responsabilidades

| Pacote | Conteúdo | Regra |
|---|---|---|
| `com.camera.model` | `Vereador`, `Projeto`, `TipoProjeto`, `EventoAtuacao` | objetos de domínio, sem I/O |
| `com.camera.api` | `SaplClient` (HTTP+Gson, 1 instância por casa), `Sapls` (gerenciador com LRU) | **único lugar que fala HTTP** |
| `com.camera.db` | `Banco` (schema, migrations, carga de CSVs), `Usuarios`, `Seguidos`, `Timeline`, `Casas` | **único lugar que fala SQL** |
| `com.camera.server` | `ServidorWeb`, `SincronizadorEspelho` (daemon de sync) | estáticos + rotas; nenhuma SQL nem HTTP de SAPL direto |
| `front/` | React + Vite: 4 páginas (`src/paginas/`), componentes compartilhados (modal de conta único, navbar, gráficos SVG) e `style.css` em `public/` | build obrigatório (`npm run build` → `dist/`); sem roteador nem lib de gráficos |

A isolação é proposital (mesmo espírito do restante do projeto): dá para trocar o
SGBD mexendo só em `db/`, ou a fonte de dados mexendo só em `api/`.

## 3. Fluxo de uma consulta (exemplo: ver os projetos de um vereador)

1. Usuário busca por nome → `GET /api/vereadores?nome=angelo` (exige sessão; sem
   cidade na conta → 409).
2. O servidor pega o `SaplClient` da **casa da conta** (`Sapls.cliente(casaId)`).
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
7. O front renderiza o cabeçalho do vereador e a linha do tempo de projetos,
   com os filtros Período/Tipo/Pesquisa aplicados no cliente (e o Panorama
   reagindo ao mesmo recorte).

## 4. Cache — como funciona por debaixo dos panos

Esta é a parte mais importante do desenho. Há **três camadas**, cada uma com um
papel, um ciclo de vida e um mecanismo de consistência próprios.

### 4.1 Visão das camadas

| Camada | Onde | O quê | Ciclo de vida | Para quê |
|---|---|---|---|---|
| **1. Cache de leitura do SAPL** | RAM, dentro de cada `SaplClient` | parlamentares, autores (parlamentar→autor), tipos de matéria, matérias completas, partido/mandato por vereador | vida do servidor; matérias com **TTL de 30 min** + stale-while-revalidate | consulta/detalhe/seguir/insights em milissegundos; não martelar o SAPL público |
| **2. Espelho persistente** | SQLite (`vereador_local`, `projeto_local`) | quem é o vereador e os projetos dele, do jeito que o SAPL respondeu | permanente (regenerável: re-espelhar refaz) | timeline instantânea e sobrevivente a restart; fonte do sync incremental |
| **3. Cache de processos** | RAM (`Sapls`) | os clientes da camada 1, um por casa | LRU, teto de **3 casas vivas** | não pagar a carga de uma casa que ninguém está usando |

### 4.2 Camada 1 — os caches dentro do `SaplClient`

Cada casa tem **uma instância** de `SaplClient`, e os caches são campos dela.
Cinco caches, cada um com a estratégia que o dado pede:

- **Parlamentares** (`cacheParlamentares` + JSON bruto por id): baixado uma vez
  do endpoint `/parlamentares/parlamentar/`, **nunca recarrega** — a lista muda
  na velocidade de eleição, não de navegação.
- **Autores** (`cacheParlamentarParaAutor`): o SAPL não filtra matéria por
  autor; este mapa (id do parlamentar → id do "autor" nas matérias) é o que
  permite filtrar localmente. Baixado de `/base/autor/`, nunca recarrega.
- **Tipos de matéria** (`cacheTiposProjeto`): id → sigla/descrição. **Os ids
  variam por instalação** — nunca hardcode; as siglas consultadas
  (`PLO, PLC, PDL, PRL, PEMLO`, em `SIGLAS_CONSULTA`) são traduzidas para ids
  da casa na hora do download. Nunca recarrega.
- **Matérias** (`cacheMaterias`): a lista completa das matérias dos 5 tipos —
  ~6 mil objetos JSON numa casa típica. **Este é o único cache com TTL**, de
  30 min, porque é o que envelhece (projetos novos são apresentados todo dia).
  Detalhes de vida abaixo.
- **Partido/mandato** (`cachePartidoMandato`): 2 requisições (filiação +
  mandato) por vereador, feitas só na primeira visita; mudam raramente.

### 4.3 O ciclo de vida do cache de matérias (TTL + SWR)

O estado tem três idades possíveis, e cada uma segue um caminho:

```
consulta chega
   │
   ├─ cache NULO (casa fria, 1ª vez no servidor)          → CAMINHO FRIO
   │    bloqueia de verdade: baixa tudo (~28s) e publica
   │
   ├─ cache fresco (idade < 30 min)                       → CAMINHO QUENTE
   │    devolve na hora, zero rede
   │
   └─ cache vencido (idade ≥ 30 min)                      → SWR
        devolve o cache VELHO imediatamente (a resposta
        nunca espera) e recarrega em background; se duas
        requisições chegam juntas, UMA dispara a recarga
        (AtomicBoolean RECARGA_EM_ANDAMENTO) e a outra
        só usa o velho
```

**Por que só o caminho frio bloqueia:** os dados vencidos continuam sendo
verdades de ontem — para um feed de projetos, responder com eles é infinitamente
melhor que uma espera de 30s. O usuário vê o dado; 30 min depois, o dado se
atualizou sozinho.

### 4.4 Os dois padrões de concorrência que protegem os caches

Estes dois bugs **aconteceram de verdade** e definiram o padrão do código:

1. **Publicação só quando completo.** Todo carregador monta o resultado em uma
   **variável local** e só atribui ao campo no fim. Publicar antes de encher fazia
   um leitor ver o campo não-nulo e iterar lista vazia (a 1ª busca pós-cadastro
   devolvia 0 vereadores).
2. **Check-inside-lock nos garantidores.** `garantirParlamentares()` etc. são
   `synchronized` e re-checam `if (cache == null)` DENTRO do lock. Sem isso, o
   aquecimento em background e a primeira requisição carregavam em paralelo e uma
   thread iterava a lista que a outra estava enchendo (race real).

Para as matérias, o lock é um objeto dedicado (`LOCK_MATERIAS`) e os **leitores
nem entram no lock**: usam a referência publicada, e trocar uma referência é
atômico na JVM. O lock existe só para a carga em si.

### 4.5 Carga paralela das páginas (nov/2026)

O download completo é paginado em 100 matérias por página (~60 páginas numa casa
grande). Hoje:

1. A **página 1 vai sozinha** — além das 100 primeiras matérias, ela traz
   `pagination.total_entries`, que diz quantas páginas existem.
2. As páginas 2..N disparam **simultâneas** num pool de **6 threads** criado só
   para aquela carga (e desligado no fim — sem thread solta). O `HttpClient`
   atende requisições concorrentes; uma thread por requisição em voo, mesmo
   modelo da daemon de sync.
3. Os resultados são coletados **na ordem das páginas** via `Future`s — não
   importa qual voltou primeiro; a lista final é idêntica à sequencial.
4. **404 numa página** é variação transitória da API (às vezes sinaliza o fim
   com 404): a página conta como vazia e as demais seguem. Qualquer outro erro
   aborta a carga inteira — o cache **não é publicado** e a próxima consulta
   tenta de novo (mesmo contrato da carga sequencial antiga).

Medido (Nova Friburgo, 60 páginas, nov/2026): **~57s sequencial → ~28s com 6
threads**. Com **10 threads deu 31s** — pior: o SAPL **regula concorrência**,
engordando a latência por página à medida que as requisições simultâneas
aumentam. 6 simultâneas é o ponto ótimo e o educado: é serviço público municipal.

O **sync incremental não usa** este caminho (1–2 páginas por ciclo, sequencial
já é instantâneo).

### 4.6 Quem esquenta o cache, e quando

- **Boot: nada.** Não existe casa padrão — o servidor sobe em segundos, sem
  rede. (Até nov/2026 havia aquecimento no boot da casa primária; com o
  tratamento nacional isso saiu.)
- **Cadastro / troca de cidade**: a casa escolhida entra em aquecimento
  **em background** (thread daemon por casa). A resposta do POST volta na hora.
- **Primeira consulta/follow/insights de casa fria**: o caminho frio bloqueia
  uma vez (~28s) e dali em diante é tudo quente.
- **Sync incremental** (abaixo): aquece *de leve* — só busca o que é novo.

Consequência honesta: **o cache vive na RAM e morre a cada restart** — todas as
casas voltam a frio (o espelho persiste, mas é outra camada). E o LRU de 3 casas
pode evictar uma casa viva se 4+ forem alternadas.

### 4.7 Camada 2 — o espelho (SQLite) e o sync incremental

Seguir um vereador espelha seus projetos em `projeto_local` (UPSERT por
`id_sapl`, uma transação, fila `executorEspelho` de um thread só — a resposta do
POST não espera). A timeline lê **só do espelho**: por isso abre em ~7 ms
independente do estado do SAPL.

O espelho é um **retrato do momento do follow** por natureza — e é exatamente o
que o **sync incremental** (`server/SincronizadorEspelho`, daemon do boot, ciclo
de 15 min) corrige:

1. A cada ciclo, um `SELECT DISTINCT` devolve as **casas** que têm algum
   vereador seguido (o trabalho é **por casa, não por usuário** — 10 mil contas
   em 40 cidades = ~40 buscas por ciclo).
2. Para cada casa, **uma única query** no SAPL com
   `materialegislativa?data_apresentacao__gte=<última sync − 1 dia>`: só o que
   é novo (normalmente 0–2 páginas). O dia a menos é sobreposição de segurança
   contra relógio/latência; o UPSERT por `id_sapl` torna a sobreposição
   inofensiva (regravar é idempotente).
3. O resultado é filtrado **localmente** contra todos os `autor_id` seguidos
   daquela casa e espelhado em lote. A marca avança em
   `casa_legislativa.ultima_sync`.
4. **Falha não avança a marca**: SAPL fora do ar → o ciclo seguinte re-tenta
   com a janela maior (autocura, sem matéria perdida). Primeira marca: só
   grava, sem buscar (o follow já espelhou o passado).

Limitação documentada: mudança de `em_tramitacao` em matéria **antiga** (sem
nova `data_apresentacao`) não é captada — só o espelho completo do follow
regravaria. Projetos novos, o caso importante, chegam sozinhos ao feed.

### 4.8 Camada 3 — LRU de casas vivas

`api/Sapls` mantém no máximo **3 clientes vivos** (LRU com `LinkedHashMap` de
access-order). Criou o 4º? O menos recentemente usado sai. **Eviction não perde
dado nenhum**: o espelho dos seguidos está no SQLite — a timeline nunca degrada;
só a consulta avulsa daquela casa volta ao caminho frio temporariamente. As
casas seguidas (tocadas pelo sync a cada 15 min) competem nesse mesmo teto —
se o churn incomodar, o remédio é subir o teto, pagando memória.

## 5. Multi-casa: "cache segue o uso"

- **Sem casa padrão** (desde nov/2026): cada conta nasce com a cidade escolhida
  no cadastro (obrigatório) — as consultas, o follow e o sync usam o SAPL dela.
- No cadastro, o usuário escolhe entre as casas **com SAPL confirmado no ar**
  (coluna `Ativa` no `casas_legislativas.csv`, ~978 casas ativas de 1048
  sondadas; a sondagem é um GET que precisa retornar 200, com a URL normalizada —
  barra final duplicada derrubava 96% dos resultados).
- Trocar cidade **limpa os seguidos** (avisado no modal antes de aplicar) e
  aquece a casa nova em background.
- Consulta avulsa de casa sem cache roda no caminho lento e não vira cache
  permanente.

## 6. Seguir um vereador e a timeline (pipeline assíncrono)

1. `POST /api/seguidos {id}` responde **rápido**: grava o `seguimento`
   (PK composta impede duplicar) e faz o espelho do vereador.
2. Em background, uma fila de um único thread (`executorEspelho`) busca os projetos
   do vereador no SAPL e faz UPSERT em `projeto_local` numa única transação.
3. A timeline lê **só do espelho** (`JOIN seguimento`, ordenação
   `data DESC NULLS LAST, ano DESC, numero DESC`, paginação de 20, índice
   `idx_projeto_autor`). Por isso ela abre instantaneamente independente do
   estado da API. Aceita recortes: `?autor=` (vereador) e `?tema=` (busca na
   ementa, LIKE do espelho local).
4. Deixar de seguir remove só o `seguimento`; o espelho fica (cache inofensivo e
   regenerável).
5. Projetos novos chegam sozinhos via **sync incremental** (§4.7) — a timeline
   é viva, não um retrato.

## 7. Insights, links e conta

- **`GET /api/cidade`**: painel da **casa inteira** (página Insights) — total,
  por tipo, por ano e ranking de produção por vereador, agregados a partir do
  cache de matérias (§4.3: casa fria paga a carga na 1ª abertura, depois SWR).
  Coautoria conta para cada autor. Nomes passam por normalização de exibição
  (o SAPL vem sujo: "TUDO EM MAIÚSCULA", "Nome (Nome)").
- **Link compartilhável**: `consulta.html?projeto=<idSapl>&casa=<casaId>` abre o
  detalhe do autor destacando o projeto. O link carrega a casa de **origem** —
  ids de parlamentar e matéria **colidem entre instalações** do SAPL, então a
  rota recusa visitante de outra cidade *antes* de qualquer lookup. Resolução:
  espelho primeiro; fora dele, fallback de 1 requisição
  (`materialegislativa/<id>/`).
- **Sessões > 30 dias** são apagadas no boot (sessão não é histórico).

## 8. Front-end

- **4 páginas:** `index.html` (apresentação), `consulta.html` (busca ↔ detalhe,
  com `?id=` e `?projeto=` abrindo direto o detalhe), `timeline.html` (feed +
  sidebar "Seguindo" recolhível no mobile) e `insights.html` (panorama da
  cidade). A antiga `sobre.html` foi mergida no index.
- **Tema claro/escuro** com CSS custom properties; preferência em `localStorage`,
  respeitando `prefers-color-scheme` na primeira visita; aplicado por script inline
  no `<head>` antes do render para não haver flash.
- Front em React (dez/2026): o antigo `app.js` com wiring condicional (`if (el)`
  contra elementos ausentes — bug real da era vanilla) foi substituído por
  componentes; o modal de conta, que era duplicado nas 4 páginas, virou o
  componente único `front/src/componentes/ModalConta.jsx`.
- Extras: skeleton de carregamento, erros com "Tentar novamente", toasts, datas
  relativas com data completa no tooltip, "voltar ao topo", "Copiar link"
  (link interno do Vota+ — §7) e botão "Perguntar à IA" (ChatGPT, Claude,
  Perplexity, Grok e Copilot via parâmetro de URL; Gemini não oferece `?q=`).
- No mobile (≤640px): o botão da conta fica só com o ícone (o card do menu é o
  mesmo dos dois tamanhos) e o "Sair" vira item do card; os filtros do detalhe
  empilham full-width.

## 9. Desempenho — números medidos

| Operação | Sem otimizações | Atual |
|---|---|---|
| Consultar projetos de um vereador (cache frio) | minutos | ~28s uma vez (carga paralela de ~60 páginas) |
| Consultar projetos (cache quente) | minutos (a cada consulta) | **~5–50 ms** |
| Detalhe do vereador (2ª visita) | ~1,8 s (2 chamadas) | **~6 ms** |
| Timeline | — | **~7 ms** (só SQLite) |
| Seguir vereador + espelho | minutos | resposta em ms + espelho em ~2 s |
| Warmup de casa | ~57s (60 páginas sequenciais) | **~28s** (6 simultâneas; 10 deu 31s — o SAPL regula concorrência) |
| Sync incremental (por casa/ciclo) | — | 0–2 requisições; 0 se nada é novo |
| Criar conta | — | **~110 ms** (PBKDF2 100k iterações — custo de segurança proposital) |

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
- Verificação padrão a cada mudança: `javac` limpo + `npm run build` do front +
  testes de rota com curl.
