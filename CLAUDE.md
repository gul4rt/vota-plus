# CLAUDE.md — contexto do projeto Vota+

Site para acompanhar a atuação de vereadores (projetos legislativos do SAPL),
nacional (não há casa padrão), com contas de usuário, "seguir vereador" e
timeline — **consulta e timeline exigem login** (o anônimo vê só index/sobre
embutido no index). Projeto de faculdade (FIAP Fase 3 / HackGov). **Este
arquivo agora é VERSIONADO no repo (desde dez/2026) — mudanças nele vão
no mesmo commit+push do código que as motivou.**

**Status (13/11/2026): consulta atrás de login, tratamento nacional (sem casa
padrão — Nova Friburgo desativada como primária), menu de conta com troca de
senha/cidade, trocar cidade limpa os seguidos. SYNC INCREMENTAL DO ESPELHO no
ar (`server/SincronizadorEspelho`, daemon 15 min — ver decisão 6). Docs em `docs/`: `modelagem-banco.md`
(MER, formas normais, modelo físico, DDL) e `arquitetura.md`.**

**MIGRAÇÃO REACT (06/12/2026): NO AR NA MASTER. 100% do front é React em
`front/` — Vite multi-página (4 entradas, sem roteador SPA), `ServidorWeb`
serve `front/dist` (gerado, NÃO vai pro git). Componentes compartilhados em
`front/src/componentes/` (Sessao, Toast, Tooltip, Navbar, ModalConta único,
BotaoTema, graficos genéricos, CartaoEvento/CartaoPost). O `web/` legado foi
REMOVIDO. Build obrigatório antes de subir o servidor. Dev com hot-reload:
`cd front && npm run dev` (proxy /api → :8080). `style.css` segue em
`front/public/` referenciado por <link> (não importado como módulo).**

## Como compilar e rodar (a partir da RAIZ do projeto)

```bash
# front (primeira vez e a cada mudança de front):
cd front && npm install && npm run build && cd ..
# backend + servidor:
javac -encoding UTF-8 -cp "lib/*" -d bin $(find src -name "*.java")
java -cp "bin:lib/*" com.camera.server.ServidorWeb
```

- Rodar da raiz: os estáticos (`front/dist`) e `votaplus.db` resolvem por
  caminho relativo — de outro diretório, páginas 404 e banco no lugar errado.
- Clone novo: `cd front && npm install && npm run build` ANTES de subir o
  servidor (o `dist/` é gerado e não vai pro git).
- Porta fixa 8080. Sem Maven/Gradle: JDK 17+ + `lib/gson-2.10.1.jar` +
  `lib/sqlite-jdbc-3.46.1.3.jar` (versões fixas).
- `votaplus.db` no .gitignore; caminho trocável pela env `VOTAPLUS_DB`
  (docker-compose usa isso p/ volume persistente).

## Arquitetura

**Pools HTTP (nov/2026)**: API = 4 threads (o SAPL é o gargalo); estáticos têm
pool PRÓPRIO de 8 via despacho async no handler `/` (`HttpContext` não tem
executor por contexto neste JDK) — consulta fria (~60s) não congela o CSS/JS.

```
front/ (React + Vite; build -> front/dist) --fetch--> ServidorWeb (com.sun.net.httpserver, :8080)
                                                       ├─> api/SaplClient (HTTP+Gson; 1 por casa)
                                                       │     └─> SAPL de cada casa (api/<casa>)
                                                       └─> db/* (único lugar que fala SQL)
front/src/  = componentes (Sessao, ModalConta, Navbar, graficos SVG) + paginas/<X>.jsx
front/public/style.css = único CSS (tokens nos 2 temas), referenciado por <link>
model/ = domínio (Vereador, Projeto, TipoProjeto, EventoAtuacao)
api/   = SaplClient + Sapls (gerenciador 1 cliente por casa, LRU teto 3)
db/    = Banco (schema+migrations), Usuarios, Seguidos, Timeline, Casas
server/ = ServidorWeb: estáticos (front/dist) + rotas /api/*
```

### Rotas (ServidorWeb.java)
- Consulta e timeline EXIGEM SESSÃO: sem login → 401; logado sem cidade → 409
  "Escolha a sua cidade no cadastro para consultar" (`responderSemCasa`).
- `GET /api/vereadores?nome=` → `[{id, nome, nomeCompleto, foto, ativo}]` (400/401/409)
- `GET /api/vereador?id=` → cartão completo, com objeto `casa` (a casa DA CONTA;
  o front usa no meta do detalhe — NÃO hardcodar cidade no JS de novo) (400/404)
- `GET /api/projetos?id=` → `{vereador, total, projetos:[{idSapl, tipo, numero, ano,
  data, ementa, emTramitacao}]}` (400/404)
- `GET /api/projeto?idSapl=N&casa=C` → `{autorId}` — resolve o link compartilhável
  `consulta.html?projeto=N&casa=C` (401/400/404/502). O link carrega a casa de
  ORIGEM e a rota recusa ANTES de qualquer lookup se o visitante é de outra
  cidade (ids de parlamentar/materia COLIDEM entre instalações do SAPL — sem
  isso, o detalhe abriria o vereador errado da cidade do visitante). Espelho
  primeiro (casaId conferida mesmo em link sem casa); fora dele, fallback de 1
  requisição (`materialegislativa/<id>/`, 404 tratado como não-encontrado).
- `GET /api/casas?q=` → `[{id, nome, uf}]` — só casas com SAPL ativo (menus do
  cadastro e de trocar cidade; pública, sem login)
- `GET /api/cidade` → painel "Sua cidade" da casa da conta: `{casa, totalProjetos,
  parlamentaresComProjeto, porTipo[], porAno[], ranking[≤10]}` (401/409 como as
  consultas). Agregação da CASA INTEIRA no `SaplClient.estatisticasCasa()` a
  partir do cache de matérias (SWR — casa fria paga a carga na 1ª chamada, ~1 min;
  plano B aprovado: se incomodar, trocar p/ só os seguidos, direto do espelho).
  Coautoria: projeto com N autores conta 1 no total e 1 pra CADA autor no ranking.
  Nomes do ranking passam por `normalizarNomeExibicao` (o SAPL vem sujo:
  "DUDU CANELLA" → Capitalizado, "Samuel (SAMUEL)" → "Samuel"; alcunha real
  tipo "Zé do Bar (José)" fica; só EXIBIÇÃO — espelho/consulta intocados).
- `POST /api/registrar` `{nome, senha, casaId}` → `{nome, casa}` + cookie — **casaId
  OBRIGATÓRIO** (400 sem ele; 400 casa inexistente; 409 nome duplicado)
- `POST /api/login` → `{nome, casa}` + cookie (401) · `POST /api/logout` ·
  `GET /api/eu` → `{nome, casa}` ou 401
- `POST /api/eu/senha` `{senhaAtual, novaSenha}` → troca a própria senha (confere a
  atual em tempo constante, PBKDF2 com salt novo) (400/401)
- `POST /api/eu/cidade` `{casaId}` → troca a cidade da conta **E LIMPA OS SEGUIDOS**
  (resposta traz `seguidosRemovidos`), aquece o cache da casa nova em background
  (400/401) — o front avisa no modal antes de aplicar
- `GET/POST/DELETE /api/seguidos` → lista / seguir / deixar de seguir (401 sem login)
- `GET /api/timeline?pagina=N&autor=X&tema=Y` → feed do espelho, página de 20, `temMais` via
  busca de 21 (401 sem login; o LINK "Timeline" some da navbar para anônimo).
  `tema` = LIKE case-insensitive na `ementa` (espelho local, instantâneo;
  combina com `autor` — out/2026, "só o que o vereador fez sobre X").
- Erros sempre `{"erro": "..."}`; estáticos com `Cache-Control: no-cache` (assets sem
  versionamento — sem isso o navegador roda JS velho, bug já aconteceu)

## API do SAPL (reverificada ao vivo em nov/2026)

- **Filtros que FUNCIONAM**: `materialegislativa?tipo=<id>`, `?tipo__in=<id,id>`,
  `?page_size=100` (teto da API), `?ano=`, `?ano__gte=`, `?data_apresentacao=`,
  `?data_apresentacao__gte=` (base p/ sync incremental futuro), `?numero=` e combos.
  Ids de tipo variam POR INSTALAÇÃO — nunca hardcoded; descobrir via
  `cacheTiposProjeto` (PLO=1, PLC=5, PDL=6, PRL=2, PEMLO=68 aqui).
- **NÃO funcionam**: `autor=`, `tipo__sigla=`, `?ordering=` (inconsistente — não usar).
  Por isso baixa por tipo e filtra por autor localmente. `filiacao?parlamentar=` e
  `mandato?parlamentar=` sempre funcionaram.
- **Volume**: ~48k matérias sem filtro; os 5 tipos = ~5.9k = ~60 requisições com
  `tipo__in` + `page_size=100`. Sem aquecimento no boot (não há casa padrão) — o
  cadastro de cada conta e a troca de cidade aquecem a casa escolhida em background.
- **Paginação**: `{"pagination": {"next_page", "total_entries"}, "results"}`. Página
  além do fim às vezes dá **404** — carregador trata como fim da carga.
- **STALE-WHILE-REVALIDATE**: cache vencido (TTL 30 min) responde na hora e recarrega
  em background; só arranque a frio bloqueia. (Antes, a 1ª consulta a cada 30 min
  pagava a recarga de ~1 min — "lentidão que voltava do nada".)
- **PADRÃO DE PUBLICAÇÃO DE CACHE (race real)**: carregadores montam em variável LOCAL
  e publicam o campo só no FIM; garantidores (`garantir*`) são `synchronized`.
  Publicar antes de encher fazia leitor iterar lista vazia (1ª busca pós-cadastro
  devolvia 0 vereadores).
- Partido: extraído da `__str__` da filiação ativa com `split(" - ")[1]` (quebra se a
  API mudar o formato). Partido/mandato têm cache pela vida do servidor (2 requisições
  por vereador, não por visita). Biografia vem em HTML (`decodificarEntidades` —
  acrescentar entidade no mapa `ENTIDADES_HTML` se aparecer nova). Campos comuns
  vazios: telefone, email, biografia, foto (sobretudo inativos) — front exibe só o que vier.

## Decisões de projeto (respeitar em edições futuras)

1. **Sem frameworks no BACKEND**: Java puro + Gson. O FRONT é React (desde
   dez/2026, migração aprovada pelo usuário — ver bloco no topo): Vite +
   react/react-dom, SEM roteador (multi-página, 1 entrada por HTML) e SEM
   biblioteca de gráficos/estado (SVG puro + contextos próprios). Simplicidade
   importa: qualquer dependência nova precisa de justificativa.
2. **`SaplClient.SIGLAS_CONSULTA`** (`PLO, PLC, PDL, PRL, PEMLO`) manda na UI **e no
   download** (`tipo__in`). Para ampliar, mexer SÓ nela. Siglas variam por instalação
   (Garopaba usa "PELOM") — casa com pouco dados nos nossos tipos é dado real.
3. **Cache em RAM no SaplClient** (parlamentares, autores, tipos, matérias c/ TTL 30 min
   + SWR, partido/mandato) — vive enquanto o servidor roda; recarga aceita de propósito.
4. **Multi-casa nacional ("cache segue o uso") — SEM CASA PADRÃO**: Nova Friburgo foi
   DESATIVADA como primária (nov/2026); `URL_CASA_PADRAO`/`idPadrao()`/`Sapls.padrao()`
   não existem mais, e o Banco não força mais NF `ativa=1` (o CSV manda). Cada conta
   nasce com a cidade escolhida no cadastro (obrigatória) e o cadastro/troca de cidade
   aquecem o cache dela em background. Consulta avulsa de casa sem cache roda no
   caminho lento sem virar cache. `api/Sapls`: LRU, `CASAS_VIVAS = 3`, sem exceção de
   evição. Eviction não perde dado (espelho no SQLite). Câmaras fora do Interlegis
   (ex.: capital de SP usa e-Sampa/SPLEGIS) estão FORA do alcance — não estão no CSV.
5. **Menu do cadastro = só casas com SAPL vivo**: a coluna `Ativa` do
   `casas_legislativas.csv` (978 de 1048 sondadas em nov/2026) alimenta
   `casa_legislativa.ativa` no boot → `/api/casas` filtra `ativa = 1`. Sondagem:
   GET `<url>/api/parlamentares/parlamentar/?page=1` == 200; **normalizar a barra
   final** (`//api` dá 404 e derrubou 96% da sondagem).
6. **Espelho ("seguir")**: seguir = upsert `vereador_local` + INSERT OR IGNORE
   `seguimento` (síncrono e rápido) + espelho de projetos em `projeto_local` (UPSERT
   por `id_sapl`, uma transação, fila `executorEspelho` single-thread — a resposta
   não espera). `autor_id` guarda o ID DO PARLAMENTAR (simplificação documentada;
   é o que a timeline usa). Desserguir mantém o espelho (cache inofensivo).
   **SYNC INCREMENTAL (nov/2026, "timeline viva")**: `server/SincronizadorEspelho`
   é uma daemon do boot que, a cada 15 min, refaz o espelho dos seguidos —
   POR CASA (DISTINCT de casas com seguidos; 1 query `data_apresentacao__gte`
   por casa/ciclo, filtrada localmente contra TODOS os autor_id seguidos
   dela; 10k contas em 40 cidades = ~40 requisições/ciclo). Marca temporal em
   `casa_legislativa.ultima_sync` (migration leve); janela recua 1 dia por
   segurança e o UPSERT torna a sobreposição inofensiva. Falha NÃO avança a
   marca (autocura — SAPL fora do ar re-tenta com janela maior). Primeira
   marca: só grava (o follow já espelhou o passado). Caminho novo em
   `SaplClient.buscarMateriasDesde` (teto de 10 páginas; não toca no cache
   de matérias). LIMITAÇÃO: mudança de `em_tramitacao` de matéria antiga sem
   nova data_apresentação não é captada (só o espelho completo do follow
   regravaria) — fase 2 se doer. Re-clicar "Seguir" reespelha, mesmo se já
   seguia. Trocar cidade limpa os seguidos
   (`Seguidos.limparSeguidos`) com aviso prévio no modal — decidido com o usuário.
7. **Front**: paleta `#022b3a #1f7a8c #bfdbf7 #e1e5f2 #ffffff` + tema escuro (tokens em
   custom properties, `[data-theme="escuro"]`, toggle na navbar, localStorage +
   `prefers-color-scheme`, aplicado por script inline no `<head>` — sem flash). Inter.
   4 páginas: index (hero + "O que é o Vota+" + "De onde vêm os dados" — a antiga
   sobre.html foi MERGIDA aqui e removida), consulta (busca ↔ detalhe; `?id=` abre o
   detalhe), timeline (feed + sidebar Seguindo, recolhível no mobile) e insights
   (panorama da cidade em página própria — nov/2026; link some pra anônimo, igual
   Timeline). O modal de
   conta está DUPLICADO nas 4 páginas (decisão sem-framework; manter iguais ao editar).
   `app.js` roda nas 4 páginas: TODA seção guardada por `if (el)` — elemento ausente
   mata o script inteiro (bug já aconteceu; auditar listeners de topo ao editar).
   Dados externos sempre com `escapar()` antes de innerHTML; `textContent` preferível.
   Botão "Perguntar à IA" (ChatGPT/Claude/Perplexity/Grok/Copilot via `?q=`; Gemini
   não tem suporte) no feed E nos cartões do detalhe; o prompt usa a casa DO
   VEREADOR do projeto (`vereadorAtual.casa`), e sem cidade conhecida fica genérico
   ("uma câmara municipal") — nunca citar cidade errada. Datas relativas com data
   completa no title.
   **Consulta logada**: anônimo vê caixa de bloqueio ("Entre na sua conta para
   consultar os vereadores da sua cidade.") + botões Entrar/Criar conta; o quadro
   "O que faz um vereador?" (legislar/fiscalizar/representar) continua visível como
   contexto, dentro do estado-busca (some junto quando o detalhe abre).
   **Menu da conta logada**: botão "ícone de usuário + nome" na navbar abre card com
   nome, cidade atual e "Trocar cidade"/"Trocar senha" (modal no modo certo). Anônimo
   NÃO vê os links "Timeline" e "Insights" na navbar (`atualizarNav` controla).
   Detalhe tem "Panorama da atuação": 3 stat tiles + gráficos SVG puros (colunas
   por ano, barras por tipo; reagem aos filtros Período/Tipo/Pesquisa (tema); tudo com visão em
   tabela e tooltip com foco de teclado). Cores de gráfico são tokens validados
   por script nos 2 temas: `--grafico-cor` (#14789e/#2196c4) e `--grafico-suave`
   (cinza de contexto, padrão ênfase). Checkbox "Comparar com a média nacional":
   `MEDIA_NACIONAL_ANUAL = 5` no app.js, HARD-CODED de propósito — cálculo próprio
   por amostra aleatória de 31 câmaras Interlegis (projetos 2025 ÷ cadeiras da
   legislatura atual; mediana 1,3, distribuição bimodal). Não trocar o ano sem
   manter a consistência ano ↔ legislatura do denominador. Os 5 cartões de tipos
   de matéria ficam RECOLHIDOS em <details> no FIM do detalhe (as siglas só fazem
   sentido lá; na busca ficavam avulsos). Grid de infos do detalhe = só contato
   (partido/mandato vivem na linha-meta — dedup). Status do feed sem contador
   ("Exibindo N projeto(s)" era ruído); `#status-timeline` vazio ocupa ZERO altura
   p/ manter a caixa Seguindo alinhada com o 1º cartão sem buraco sob o título.
   Navbar ≤640px: paddings compactados (botão Entrar cortava na borda — bug de
   transbordo corrigido). **Conta no mobile (nov/2026)**: `.nav-usuario` fica
   visível SÓ com o ícone (o `<strong>` do nome some via CSS) e o botão "Sair"
   de texto sai da navbar — logout vira item do card do menu (`#item-sair`,
   display none no desktop pra não duplicar). Card do menu é o MESMO dos dois
   tamanhos (uma só implementação).
   (Badge "Novo" desde a última visita: implementado com localStorage e
   descartado em nov/2026 — decisão do usuário foi não usar por enquanto.
   Se voltar, preferir a versão servidor: coluna usuario.ultimo_visto.)
   Detalhe tem "Panorama da atuação": 3 stat tiles + gráficos SVG puros (colunas
   por ano, barras por tipo; reagem aos filtros Período/Tipo/Pesquisa (tema); tudo com visão em
   tabela e tooltip com foco de teclado). Cores de gráfico são tokens validados
   por script nos 2 temas: `--grafico-cor` (#14789e/#2196c4) e `--grafico-suave`
   (cinza de contexto, padrão ênfase). Checkbox "Comparar com a média nacional":
   `MEDIA_NACIONAL_ANUAL = 5` no app.js, HARD-CODED de propósito — cálculo próprio
   por amostra aleatória de 31 câmaras Interlegis (projetos 2025 ÷ cadeiras da
   legislatura atual; mediana 1,3, distribuição bimodal). Não trocar o ano sem
   manter a consistência ano ↔ legislatura do denominador.
   (Badge "Novo" desde a última visita: implementado com localStorage e
   descartado em nov/2026 — decisão do usuário foi não usar por enquanto.
   Se voltar, preferir a versão servidor: coluna usuario.ultimo_visto.)
8. **Segurança**: senha PBKDF2-SHA256 100k iterações, salt 16B, comparação em tempo
   constante; sessão = token 32B em cookie `HttpOnly; SameSite=Strict`; validação de
   formato na rota (nome 3–40, senha 6–100). `senha` nunca existe no schema.
   **RECUPERAÇÃO DE SENHA (nov/2026)**: sem e-mail coletado, a volta de quem
   esquece é o CÓDIGO DE RECUPERAÇÃO — ÚNICO, nasce no cadastro (mostrado UMA
   vez no modal, com aviso); SEM regeneração (decisão do usuário: rota
   /api/eu/codigo e item de menu removidos). 20 caracteres sem I/O/0/1 (100 bits), formato XXXXX-XXXXX-XXXXX-XXXXX;
   no banco só o hash PBKDF2 ("salt:hash" em codigo_recuperacao_hash).
   `POST /api/recuperar` (pública): nome + código + senha nova → senha nova com
   salt fresco, CÓDIGO DE USO ÚNICO (morre) e TODAS as sessões da conta caem.
   Código aceito com/sem traços e em qualquer caixa (canônico antes do hash).
   O RESET DEVOLVE UM CÓDIGO NOVO (nov/2026): senha, sessões e código trocam
   num ÚNICO UPDATE (atômico); o response traz codigoRecuperacao e o front
   mostra UMA vez — a conta nunca fica sem recuperação, e fora de
   cadastro/reset não existe geração de código (nenhuma rota, nenhum menu).
   Falha genérica 401 (não revela se o nome existe); PBKDF2 é o throttle
   embutido. Front: form-recuperar + painel-codigo no modal (duplicado nas 4
   páginas; manter iguais).
9. `bin/` no .gitignore; `.vscode/settings.json` manter.
10. **ESCALA (diretriz transversal)**: toda decisão nova considera o custo por
   CICLO DE TRABALHO COMPARTILHADO (por casa, por vereador distinto seguido),
   nunca por usuário ou por visita — trabalho que cresce com o nº de contas
   deve ser achatado em trabalho único (DISTINCT de seguidos, query por casa).
   Alvo realista: dezenas → centenas de contas (demo de faculdade); desenhar
   para a PRÓXIMA ordem de grandeza, não para produção nacional. Postgres,
   filas, cache distribuído etc. só quando medirmos dor real — a regra 1
   (simplicidade) continua mandando.

## Banco (SQLite — `db/` é o único lugar que fala SQL)

`usuario(id, nome UNIQUE, senha_hash, salt, casa_id?, codigo_recuperacao_hash?,
criado_em)` ·
`sessao(id, token UNIQUE, usuario_id, criado_em)` ·
`casa_legislativa(id, nome, uf, url_sapl, ativa)` ·
`vereador_local(id_sapl, casa_id, nome, nome_completo, partido, foto)` ·
`seguimento(usuario_id, vereador_sapl_id, criado_em)` (PK composta) ·
`projeto_local(id_sapl, tipo_sigla, numero, ano, data, ementa, em_tramitacao,
autor_id, casa_id, atualizado_em)` (UNIQUE tipo+numero+ano+casa).

- `usuario`/`sessao`/`seguimento` = **dado do app** (fonte da verdade, normalizado —
  justificativa do banco na atividade FIAP); `*_local`/`casa_legislativa` = espelho/
  referência externa, regenerável, análogo a materialized view (não editar à mão).
- Conexão única compartilhada (`Banco.conexao()`), sem pool; `PRAGMA foreign_keys = ON`.
- Índice `idx_projeto_autor` em `projeto_local(autor_id)` — o feed casa autor_id
  com os seguidos; sem ele a timeline vira SCAN na tabela que cresce sem limite.
- Sessões > 30 dias são apagadas no boot (`Usuarios.limparSessoesAntigas` —
  sessão não é histórico; falha de higiene loga e não impede o servidor de subir).
- Migrations leves no boot (`ALTER TABLE ... ADD COLUMN` em try/catch de coluna já
  existente): `usuario.casa_id`, `casa_legislativa.ativa`,
  `casa_legislativa.ultima_sync` (marca do sync incremental).
- CSVs na raiz: `casas_legislativas.csv` (1048 casas Interlegis; parser separa
  da DIREITA porque nome pode ter vírgula; coluna Ativa = SAPL vivo na sondagem).

## Metas futuras (com usuário, não implementar sem pedir)

- **Fase 2 do sync incremental**: captar mudança de `em_tramitacao` em matéria
  ANTIGA (tramitar muda sem nova data_apresentacao) — ver limitação na decisão 6.
  O sync de PROJETOS NOVOS já está no ar (decisão 6).
- **Cold start**: sem aquecimento no boot, a 1ª busca de cada casa fria paga a
  carga (~28s — carga PARALELA desde nov/2026: página 1 descobre o total pelo
  pagination.total_entries, demais 2..N em pool de 6 threads; 10 threads deu
  31s — o SAPL regula concorrência, 6 é o ótimo e o educado; ver arquitetura.md
  §4.5). Mitigação atual: cadastro/troca de cidade aquecem a casa do usuário.
  Alternativa restante: aquecer as N casas mais usadas em background.
- **Migração do front para React** (pedido do usuário, dez/2026): FEITA e NO
  AR NA MASTER (merge 06/12/2026, ver bloco "MIGRAÇÃO REACT" no topo).
  Saída da lista de metas. Backend, banco e rotas /api/* intactos; decisão 1
  reescrita (sem frameworks no backend; front React sem roteador e sem lib
  de gráficos) e decisão 7 parcialmente obsoleta (modal duplicado virou o
  componente único `front/src/componentes/ModalConta.jsx`; o restante da
  decisão 7 — regras de UI — continua valendo, agora em JSX).

### Backlog aprovado pelo usuário (13/11/2026, em discussão)

- **Filtro por tema/ementa na timeline — IMPLEMENTADO (nov/2026)**: caixa
  "Pesquisar por tema" no feed (usuário pediu "Pesquisar", não "Filtrar");
  submeter vazio limpa o recorte; status mostra o contexto. Saída do
  backlog, fica aqui por histórico.
- **Painel "Sua cidade" — IMPLEMENTADO (nov/2026, escopo CASA INTEIRA, decisão
  do usuário)**: mora na página INSIGHTS (a timeline fica limpa — o dado cru
  do SAPL renderizava feio no meio do feed). 3 stat tiles + "Produção por
  vereador" (top 10, barras horizontais) + "Projetos por tipo"; mesma
  gramática visual do Panorama. `renderGraficoTipos` virou wrapper do genérico
  `renderBarrasHorizontais` (usado nos 2 lugares + ranking); rótulo de barra
  com ellipsis + `title` (coluna fixa de 64px deixava o nome transbordar SOBRE
  a barra — bug corrigido). Estados: anônimo → bloqueio; sem cidade → aviso
  com CTA "Escolher cidade"; erro → status no lugar (página dedicada não
  esconde). Saída do backlog.
- **Link compartilhável de projeto — IMPLEMENTADO (nov/2026)**: o botão
  "Copiar link" (feed e detalhe) agora copia
  `<origem>/consulta.html?projeto=<idSapl>&casa=<casaId>` (a casa evita a
  colisão de ids entre instalações — ver rota /api/projeto);
  a consulta abre o detalhe do autor, rola até o cartão e o destaca
  (contorno --acento que se esvai em 3s; `data-id-sapl` no cartão). O link do
  SAPL externo deixou de ser copiado (a matéria continua acessível na fonte).
- **Glossário de siglas — FECHADO como "coberto + tooltip" (nov/2026)**: a
  explicação completa já existia no box "O que significam PLO, PLC, PDL…?"
  (fim do detalhe); o que faltava — sigla desacompanhada no feed e no
  Insights — virou tooltip `title` com os MESMOS textos do box (mapa
  `SIGLAS_DESCRICAO` no app.js). Não duplicar os textos: uma fonte só.

## Verificação padrão antes de encerrar uma edição

```bash
javac -encoding UTF-8 -cp "lib/*" -d bin $(find src -name "*.java")
cd front && npm run build   # front mudou? build obrigatório (serve do dist/)
```
E testar as rotas com o servidor no ar (`curl http://localhost:8080/api/...`).
Bateria de QA coberta (48 testes via curl, 02/11/2026): rotas, validações, 401/404/405/409,
headers de cookie e cache, concorrência leve — tudo verde. Front React:
QA visual pós-migração feito pelo usuário página a página (06/12/2026).
