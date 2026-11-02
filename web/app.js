'use strict';

/* ============================================================
   Vota+ — lógica do front (roda nas 4 páginas).
   Todas as seções são guardadas pela existência dos seus elementos,
   porque cada página só tem o seu próprio markup.
   ============================================================ */

/* IAs com prompt por parâmetro de URL (verificado em nov/2026).
   Gemini ficou fora: não tem ?q= suportado. Claude preenche sem enviar. */
const IAS = [
  { nome: 'ChatGPT', url: 'https://chatgpt.com/?q=' },
  { nome: 'Claude', url: 'https://claude.ai/new?q=' },
  { nome: 'Perplexity', url: 'https://www.perplexity.ai/search?q=' },
  { nome: 'Grok', url: 'https://grok.com/?q=' },
  { nome: 'Copilot', url: 'https://copilot.microsoft.com/?q=' },
];

/* ===== Auxiliares ===== */

function escapar(texto) {
  const div = document.createElement('div');
  div.textContent = texto ?? '';
  return div.innerHTML;
}

function truncar(texto, maximo) {
  if (!texto || texto.length <= maximo) return texto || '';
  return texto.slice(0, maximo - 1) + '…';
}

/** "há 3 dias" pra exibir; a data completa vai no title (tooltip). */
function dataRelativa(iso) {
  if (!iso) return { curto: 'sem data', completa: 'Sem data' };
  const data = new Date(iso + 'T12:00:00');
  const completa = data.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
  const dias = Math.floor((Date.now() - data.getTime()) / 86400000);
  let curto;
  if (dias <= 0) curto = 'hoje';
  else if (dias === 1) curto = 'ontem';
  else if (dias < 30) curto = 'há ' + dias + ' dias';
  else curto = data.toLocaleDateString('pt-BR');
  return { curto, completa };
}

let toastTimer = null;
function mostrarToast(mensagem) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = mensagem;
  el.classList.add('visivel');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visivel'), 2600);
}

/** Foto pequena com placeholder (iniciais) quando não há imagem. */
function criarAvatar(foto, nome, classe) {
  if (foto) {
    const img = document.createElement('img');
    img.className = 'avatar ' + (classe || '');
    img.alt = '';
    img.src = foto;
    return img;
  }
  const placeholder = document.createElement('span');
  placeholder.className = 'avatar-placeholder ' + (classe || '');
  placeholder.textContent = (nome || '?').trim().charAt(0).toUpperCase();
  return placeholder;
}

/* ===== Tema claro/escuro (todas as páginas) ===== */

(function () {
  const botaoTema = document.getElementById('botao-tema');
  if (!botaoTema) return;
  botaoTema.addEventListener('click', () => {
    const atual = document.documentElement.dataset.theme === 'escuro' ? 'claro' : 'escuro';
    document.documentElement.dataset.theme = atual;
    try {
      localStorage.setItem('votaplus-tema', atual);
    } catch (e) {
      /* sem localStorage (modo privado): só não persiste */
    }
  });
})();

/* ===== Conta e sessão ===== */

const navUsuario = document.getElementById('nav-usuario');
let usuarioLogadoNome = null;
let usuarioCasa = null; // {id, nome, uf, url} da casa do usuário (null = padrão)
const botaoEntrar = document.getElementById('botao-entrar');
const botaoSair = document.getElementById('botao-sair');
const fundoModal = document.getElementById('fundo-modal');
const botaoFecharModal = document.getElementById('botao-fechar-modal');
const modalStatus = document.getElementById('modal-status');
const formEntrar = document.getElementById('form-entrar');
const formRegistrar = document.getElementById('form-registrar');

if (botaoEntrar && botaoSair && fundoModal && botaoFecharModal
    && formEntrar && formRegistrar) {
  botaoEntrar.addEventListener('click', () => abrirModal(false));
  botaoFecharModal.addEventListener('click', fecharModal);
  fundoModal.addEventListener('click', (e) => {
    if (e.target === fundoModal) fecharModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !fundoModal.hidden) fecharModal();
  });

  formEntrar.addEventListener('submit', async (e) => {
    e.preventDefault();
    await submeterConta('/api/login', {
      nome: document.getElementById('entrar-nome').value.trim(),
      senha: document.getElementById('entrar-senha').value,
    });
  });

  formRegistrar.addEventListener('submit', async (e) => {
    e.preventDefault();
    const corpo = {
      nome: document.getElementById('registrar-nome').value.trim(),
      senha: document.getElementById('registrar-senha').value,
    };
    const casaSelecionada = casasNoDatalist.get(
      document.getElementById('registrar-casa').value.trim());
    if (casaSelecionada) {
      corpo.casaId = casaSelecionada;
    }
    await submeterConta('/api/registrar', corpo);
  });

  // Seletor de cidade: filtra as 1048 casas conforme digita (Goal 5)
  const campoCasa = document.getElementById('registrar-casa');
  let filtroCidadesTimer = null;
  campoCasa.addEventListener('input', () => {
    clearTimeout(filtroCidadesTimer);
    filtroCidadesTimer = setTimeout(buscarCasas, 300);
  });

  botaoSair.addEventListener('click', async () => {
    try {
      await fetch('/api/logout', { method: 'POST' });
    } finally {
      atualizarNav(null, null);
      mostrarToast('Sessão encerrada.');
    }
  });
}

const casasNoDatalist = new Map(); // "Nome (UF)" -> id

async function buscarCasas() {
  const campo = document.getElementById('registrar-casa');
  const lista = document.getElementById('lista-casas');
  if (!campo || !lista) return;
  const termo = campo.value.trim();
  if (termo.length < 2) {
    lista.innerHTML = '';
    casasNoDatalist.clear();
    return;
  }
  try {
    const resposta = await fetch('/api/casas?q=' + encodeURIComponent(termo));
    if (!resposta.ok) return;
    const dados = await resposta.json();
    lista.innerHTML = '';
    casasNoDatalist.clear();
    for (const casa of dados) {
      const rotulo = casa.nome + ' (' + casa.uf + ')';
      const op = document.createElement('option');
      op.value = rotulo;
      lista.appendChild(op);
      casasNoDatalist.set(rotulo, casa.id);
    }
  } catch {
    /* seletor é opcional; falha não bloqueia o cadastro */
  }
}

// Verifica a sessão ao abrir a página
(async () => {
  try {
    const resposta = await fetch('/api/eu');
    if (resposta.ok) {
      const dados = await resposta.json();
      atualizarNav(dados.nome, dados.casa);
    } else {
      atualizarNav(null, null);
    }
  } catch {
    atualizarNav(null, null);
  }
})();

async function submeterConta(url, corpo) {
  definirModalStatus('Enviando...', false);
  try {
    const resposta = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
    });
    const dados = await resposta.json();
    if (!resposta.ok) {
      definirModalStatus('Erro: ' + (dados.erro || 'Falha na operação'), true);
      return;
    }
    fecharModal();
    atualizarNav(dados.nome, dados.casa);
    mostrarToast(url.endsWith('registrar') ? 'Conta criada!' : 'Bem-vindo(a), ' + dados.nome + '!');
  } catch (erro) {
    definirModalStatus('Erro: ' + erro.message, true);
  }
}

function abrirModal() {
  fundoModal.hidden = false;
  modalStatus.textContent = '';
  document.getElementById('entrar-nome').focus();
}

function fecharModal() {
  fundoModal.hidden = true;
}

function definirModalStatus(mensagem, erro) {
  modalStatus.textContent = mensagem;
  modalStatus.classList.toggle('erro', erro);
}

function atualizarNav(nome, casa) {
  if (!botaoEntrar || !botaoSair || !navUsuario) return; // página sem nav-conta
  const logado = !!nome;
  usuarioLogadoNome = logado ? nome : null;
  usuarioCasa = logado ? (casa || null) : null;
  botaoEntrar.hidden = logado;
  botaoSair.hidden = !logado;
  navUsuario.hidden = !logado;
  if (logado) {
    navUsuario.textContent = '';
    const rotulo = document.createElement('span');
    rotulo.textContent = 'Olá, ';
    const forte = document.createElement('strong');
    forte.textContent = nome;
    navUsuario.appendChild(rotulo);
    navUsuario.appendChild(forte);
  }
  recarregarSeguidos();
  recarregarTimeline();
}

/* ============================================================
   CONSULTA (consulta.html) — busca e detalhe do vereador
   ============================================================ */

const campoNome = document.getElementById('campo-nome');
const estadoBusca = document.getElementById('estado-busca');
const estadoDetalhe = document.getElementById('estado-detalhe');

if (estadoBusca && estadoDetalhe && campoNome) {
  document.getElementById('form-busca').addEventListener('submit', (e) => {
    e.preventDefault();
    buscarVereadores();
  });

  document.getElementById('botao-voltar').addEventListener('click', () => {
    mostrarEstadoBusca();
  });

  document.getElementById('filtro-ano').addEventListener('change', () => renderProjetos());
  document.getElementById('filtro-tipo').addEventListener('change', () => renderProjetos());

  // consulta.html?id=N abre direto no detalhe (usado pela seção Seguindo)
  const idDaUrl = new URLSearchParams(location.search).get('id');
  if (idDaUrl && /^\d+$/.test(idDaUrl)) {
    abrirDetalhe(parseInt(idDaUrl, 10));
  }
}

let vereadorAtual = null;   // {id, nome, ...detalhes}
let projetosAtual = [];     // lista completa, os filtros aplicam por cima

async function buscarVereadores() {
  const nome = campoNome.value.trim();
  const statusEl = document.getElementById('status');
  const listaVereadores = document.getElementById('lista-vereadores');
  if (!nome) {
    statusEl.textContent = 'Digite o nome de um vereador.';
    return;
  }

  statusEl.textContent = 'Buscando vereadores...';
  document.getElementById('botao-buscar').disabled = true;
  document.getElementById('carregando').hidden = false;
  listaVereadores.innerHTML = '';
  try {
    const resposta = await fetch('/api/vereadores?nome=' + encodeURIComponent(nome));
    const dados = await resposta.json();
    if (!resposta.ok) throw new Error(dados.erro || 'Erro ao buscar vereadores');
    if (dados.length === 0) {
      statusEl.textContent = 'Nenhum vereador encontrado com "' + nome + '". Tente apenas parte do nome.';
      return;
    }
    statusEl.textContent = dados.length === 1
      ? 'Vereador encontrado:'
      : 'Encontrados ' + dados.length + ' vereadores. Clique em um:';
    for (const v of dados) {
      const botao = document.createElement('button');
      botao.className = 'item-vereador';
      if (v.foto) {
        const img = document.createElement('img');
        img.className = 'mini-foto';
        img.alt = '';
        img.src = v.foto;
        botao.appendChild(img);
      }
      const nomeSpan = document.createElement('span');
      nomeSpan.textContent = v.nome;
      botao.appendChild(nomeSpan);
      if (!v.ativo) {
        const selo = document.createElement('span');
        selo.className = 'selo-inativo';
        selo.textContent = 'inativo';
        botao.appendChild(selo);
      }
      botao.addEventListener('click', () => abrirDetalhe(v.id, v.nome));
      listaVereadores.appendChild(botao);
    }
  } catch (erro) {
    statusEl.textContent = '';
    renderErroProjetos(document.getElementById('lista-vereadores'), erro.message,
      () => buscarVereadores());
  } finally {
    document.getElementById('botao-buscar').disabled = false;
    document.getElementById('carregando').hidden = true;
  }
}

function mostrarEstadoBusca() {
  estadoDetalhe.hidden = true;
  estadoBusca.hidden = false;
  vereadorAtual = null;
  projetosAtual = [];
  history.replaceState(null, '', 'consulta.html');
}

/** Abre o detalhe: busca dados no SAPL e monta o estado detalhe. */
async function abrirDetalhe(id, nomeConhecido) {
  document.getElementById('lista-vereadores').innerHTML = '';
  const statusEl = document.getElementById('status');
  statusEl.textContent = 'Carregando dados de ' + (nomeConhecido || 'vereador') + '...';

  estadoBusca.hidden = true;
  estadoDetalhe.hidden = false;
  history.replaceState(null, '', 'consulta.html?id=' + id);

  // reset do detalhe enquanto carrega
  document.getElementById('vereador-nome').textContent = nomeConhecido || 'Carregando...';
  document.getElementById('vereador-meta').textContent = '';
  document.getElementById('vereador-info').innerHTML = '';
  document.getElementById('biografia-caixa').hidden = true;
  document.getElementById('lista-projetos').innerHTML = '';
  document.getElementById('erro-projetos').innerHTML = '';
  document.getElementById('nota-fonte').textContent = '';
  document.getElementById('skeleton-projetos').hidden = false;

  try {
    const [respostaDetalhes, respostaProjetos] = await Promise.all([
      fetch('/api/vereador?id=' + id),
      fetch('/api/projetos?id=' + id),
    ]);
    const detalhes = await respostaDetalhes.json();
    const projetos = await respostaProjetos.json();
    if (!respostaDetalhes.ok) throw new Error(detalhes.erro || 'Erro ao buscar dados do vereador');
    if (!respostaProjetos.ok) throw new Error(projetos.erro || 'Erro ao buscar projetos');

    statusEl.textContent = '';
    preencherDetalhe(detalhes);
    projetosAtual = projetos.projetos || [];
    prepararFiltros();
    renderProjetos();

    const agora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    document.getElementById('nota-fonte').textContent =
      'Última atualização: dados carregados às ' + agora + ' · Fonte: SAPL.';
  } catch (erro) {
    document.getElementById('skeleton-projetos').hidden = true;
    statusEl.textContent = '';
    renderErroProjetos(document.getElementById('erro-projetos'), erro.message,
      () => abrirDetalhe(id, nomeConhecido));
  }
}

function preencherDetalhe(v) {
  vereadorAtual = v;

  document.getElementById('vereador-nome').textContent = v.nome;
  const partes = [];
  if (v.partido) partes.push(v.partido);
  partes.push('Vereador(a)', 'Câmara Municipal de Nova Friburgo');
  if (v.mandato) partes.push('Mandato ' + v.mandato);
  document.getElementById('vereador-meta').textContent = partes.join(' · ');

  // avatar: foto real ou placeholder com a inicial
  const img = document.getElementById('vereador-foto');
  const placeholder = document.getElementById('avatar-placeholder');
  if (v.foto) {
    img.src = v.foto;
    img.hidden = false;
    placeholder.hidden = true;
  } else {
    img.hidden = true;
    placeholder.hidden = false;
    placeholder.textContent = (v.nome || '?').charAt(0).toUpperCase();
  }

  // infos (só o que vier da API)
  const info = document.getElementById('vereador-info');
  info.innerHTML = '';
  const dado = (rotulo, valor) => {
    if (!valor) return;
    const div = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = rotulo;
    dd.textContent = valor;
    div.appendChild(dt);
    div.appendChild(dd);
    info.appendChild(div);
  };
  dado('E-mail', v.email);
  dado('Telefone', v.telefone);
  dado('Partido', v.partido);
  dado('Mandato', v.mandato);
  info.hidden = info.children.length === 0;

  const biografiaCaixa = document.getElementById('biografia-caixa');
  if (v.biografia) {
    document.getElementById('vereador-biografia').textContent = v.biografia;
    biografiaCaixa.hidden = false;
    biografiaCaixa.open = false;
  } else {
    biografiaCaixa.hidden = true;
  }

  prepararBotaoSeguir(v.id);
}

/** Popula os selects Período/Tipo com os valores que existem nos projetos. */
function prepararFiltros() {
  const selectAno = document.getElementById('filtro-ano');
  const selectTipo = document.getElementById('filtro-tipo');
  const anos = [...new Set(projetosAtual.map((p) => p.ano))].sort((a, b) => b - a);
  const tipos = [...new Set(projetosAtual.map((p) => p.tipo))].sort();

  selectAno.innerHTML = '<option value="">Todos</option>';
  for (const ano of anos) {
    const op = document.createElement('option');
    op.value = ano;
    op.textContent = ano;
    selectAno.appendChild(op);
  }
  selectTipo.innerHTML = '<option value="">Todos</option>';
  for (const tipo of tipos) {
    const op = document.createElement('option');
    op.value = tipo;
    op.textContent = tipo;
    selectTipo.appendChild(op);
  }
}

/** Renderiza os cartões de projeto na linha do tempo, aplicando os filtros. */
function renderProjetos() {
  document.getElementById('skeleton-projetos').hidden = true;
  const lista = document.getElementById('lista-projetos');
  lista.innerHTML = '';

  const ano = document.getElementById('filtro-ano').value;
  const tipo = document.getElementById('filtro-tipo').value;
  const filtrados = projetosAtual.filter((p) =>
    (!ano || String(p.ano) === ano) && (!tipo || p.tipo === tipo));

  const statusEl = document.getElementById('status');
  if (projetosAtual.length === 0) {
    statusEl.textContent =
      'Nenhum projeto dos tipos PLO, PLC, PDL, PRL ou PEMLO encontrado para este vereador.';
    return;
  }
  statusEl.textContent = '';
  if (filtrados.length === 0) {
    lista.innerHTML = '<div class="caixa-vazio">Nenhum projeto com esses filtros.</div>';
    return;
  }
  for (const p of filtrados) {
    lista.appendChild(criarCartaoEvento(p, false));
  }
}

/* ===== Seguir (botão no detalhe do vereador) ===== */

const botaoSeguir = document.getElementById('botao-seguir');
const seguidosSet = new Set();
let vereadorAtualId = null;

function prepararBotaoSeguir(id) {
  if (!botaoSeguir) return; // elemento só existe na consulta
  vereadorAtualId = id;
  botaoSeguir.hidden = false;
  pintarBotaoSeguir();
}

function pintarBotaoSeguir() {
  if (!botaoSeguir) return;
  const seguindo = vereadorAtualId != null && seguidosSet.has(vereadorAtualId);
  botaoSeguir.textContent = seguindo ? 'Seguindo' : 'Seguir';
  botaoSeguir.classList.toggle('botao-primario', !seguindo);
  botaoSeguir.classList.toggle('botao-seguindo', seguindo);
}

if (botaoSeguir) {
  botaoSeguir.addEventListener('click', async () => {
    if (!usuarioLogadoNome) {
      abrirModal();
      return;
    }
    if (vereadorAtualId == null) return;
    const seguindo = seguidosSet.has(vereadorAtualId);
    botaoSeguir.disabled = true;
    try {
      const resposta = await fetch('/api/seguidos', {
        method: seguindo ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: vereadorAtualId }),
      });
      const dados = await resposta.json();
      if (!resposta.ok) {
        mostrarToast(dados.erro || 'Falha ao atualizar seguimento');
        return;
      }
      if (seguindo) {
        seguidosSet.delete(vereadorAtualId);
        mostrarToast('Você deixou de seguir este vereador.');
      } else {
        seguidosSet.add(vereadorAtualId);
        mostrarToast('Seguindo! Os projetos aparecem na Timeline em instantes.');
      }
      pintarBotaoSeguir();
    } catch (erro) {
      mostrarToast('Erro: ' + erro.message);
    } finally {
      botaoSeguir.disabled = false;
    }
  });
}

async function recarregarSeguidos() {
  seguidosSet.clear();
  if (!usuarioLogadoNome) {
    pintarBotaoSeguir();
    return;
  }
  try {
    const resposta = await fetch('/api/seguidos');
    if (resposta.ok) {
      for (const s of await resposta.json()) {
        seguidosSet.add(s.id);
      }
    }
  } catch {
    /* sem lista, o botão mostra "Seguir" e o POST corrige no servidor */
  }
  pintarBotaoSeguir();
}

/* ============================================================
   TIMELINE (timeline.html) — feed editorial + seção Seguindo
   ============================================================ */

const statusTimeline = document.getElementById('status-timeline');
const feedEl = document.getElementById('feed');
const botaoMais = document.getElementById('botao-mais');
let paginaTimeline = 0;
let filtroAutor = null; // {id, nome} quando o feed está filtrado num vereador

if (feedEl && botaoMais) {
  botaoMais.addEventListener('click', () => carregarTimeline(true));
  // o carregamento inicial acontece via atualizarNav (checagem de sessão acima)

  // "voltar ao topo" aparece depois de rolar
  const voltarTopo = document.getElementById('voltar-topo');
  window.addEventListener('scroll', () => {
    voltarTopo.hidden = window.scrollY < 600;
  });
  voltarTopo.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // toggle da lista Seguindo no mobile
  const caixaSeguindo = document.getElementById('seguindo-caixa');
  document.getElementById('seguindo-toggle').addEventListener('click', () => {
    caixaSeguindo.classList.toggle('aberto');
  });

  // clique fora fecha menus de IA abertos
  document.addEventListener('click', (e) => {
    for (const menu of document.querySelectorAll('.menu-ia-lista')) {
      if (!menu.hidden && !menu.parentElement.contains(e.target)) {
        menu.hidden = true;
      }
    }
  });
}

async function recarregarTimeline() {
  if (!feedEl) return; // página sem timeline
  paginaTimeline = 0;
  filtroAutor = null;
  feedEl.innerHTML = '';
  botaoMais.hidden = true;
  document.getElementById('erro-timeline').innerHTML = '';
  document.getElementById('seguindo-lista').innerHTML = '';
  renderSeguindo();
  if (!usuarioLogadoNome) {
    document.getElementById('skeleton-feed').hidden = true;
    feedEl.innerHTML = '<div class="caixa-vazio">Entre na sua conta para ver a timeline ' +
      'dos vereadores que você segue.</div>';
    statusTimeline.textContent = '';
    return;
  }
  await carregarTimeline(false);
}

async function carregarTimeline(mais) {
  const pagina = paginaTimeline + 1;
  statusTimeline.textContent = 'Carregando...';
  botaoMais.disabled = true;
  if (!mais) {
    document.getElementById('skeleton-feed').hidden = false;
    feedEl.innerHTML = '';
    document.getElementById('erro-timeline').innerHTML = '';
  }
  try {
    let url = '/api/timeline?pagina=' + pagina;
    if (filtroAutor) url += '&autor=' + filtroAutor.id;
    const resposta = await fetch(url);
    const dados = await resposta.json();
    if (!resposta.ok) throw new Error(dados.erro || 'Erro ao carregar a timeline');

    document.getElementById('skeleton-feed').hidden = true;
    if (!mais) feedEl.innerHTML = '';
    paginaTimeline = pagina;
    for (const p of dados.projetos) {
      feedEl.appendChild(criarCartaoPost(p));
    }

    if (feedEl.children.length === 0) {
      statusTimeline.textContent = '';
      feedEl.innerHTML = usuarioLogadoNome
        ? '<div class="caixa-vazio">Nada por aqui ainda. ' +
          '<a href="consulta.html">Encontre vereadores</a> para seguir e montar sua timeline.</div>'
        : '<div class="caixa-vazio">Entre na sua conta para ver a timeline.</div>';
    } else {
      statusTimeline.textContent = filtroAutor
        ? 'Exibindo projetos de ' + filtroAutor.nome + ' (' + feedEl.children.length + ').'
        : 'Exibindo ' + feedEl.children.length + ' projeto(s).';
    }
    botaoMais.hidden = !dados.temMais;
  } catch (erro) {
    document.getElementById('skeleton-feed').hidden = true;
    statusTimeline.textContent = '';
    renderErroProjetos(document.getElementById('erro-timeline'), erro.message,
      () => { paginaTimeline = 0; carregarTimeline(false); });
  } finally {
    botaoMais.disabled = false;
  }
}

/* ===== Seção Seguindo ===== */

let listaSeguidos = [];

async function renderSeguindo() {
  const caixa = document.getElementById('seguindo-lista');
  caixa.innerHTML = '';
  if (!usuarioLogadoNome) {
    caixa.innerHTML =
      '<p class="seguindo-vazio">Entre na sua conta para gerenciar quem você segue.</p>';
    return;
  }
  try {
    const resposta = await fetch('/api/seguidos');
    if (!resposta.ok) throw new Error('falha');
    listaSeguidos = await resposta.json();
  } catch {
    listaSeguidos = [];
  }

  if (listaSeguidos.length === 0) {
    caixa.innerHTML =
      '<p class="seguindo-vazio">Você ainda não segue ninguém.</p>' +
      '<a href="consulta.html" class="botao botao-secundario">Encontrar vereadores</a>';
    return;
  }

  for (const s of listaSeguidos) {
    const item = document.createElement('div');
    item.className = 'seguindo-item';

    item.appendChild(criarAvatar(s.foto, s.nome));

    const dados = document.createElement('div');
    dados.className = 'seguindo-dados';
    const link = document.createElement('a');
    link.className = 'seguindo-nome';
    link.href = 'consulta.html?id=' + s.id;
    link.textContent = s.nome || 'Vereador #' + s.id;
    const partido = document.createElement('div');
    partido.className = 'seguindo-partido';
    partido.textContent = s.partido || '—';
    dados.appendChild(link);
    dados.appendChild(partido);
    item.appendChild(dados);

    const acoes = document.createElement('div');
    acoes.className = 'seguindo-acoes';
    const botaoVer = document.createElement('button');
    botaoVer.className = 'botao-mini';
    botaoVer.textContent = 'Ver no feed';
    botaoVer.addEventListener('click', () => {
      filtroAutor = { id: s.id, nome: s.nome || 'Vereador #' + s.id };
      paginaTimeline = 0;
      carregarTimeline(false);
      if (window.innerWidth <= 900) {
        document.getElementById('seguindo-caixa').classList.remove('aberto');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    const botaoRemover = document.createElement('button');
    botaoRemover.className = 'botao-mini';
    botaoRemover.textContent = 'Deixar de seguir';
    // confirmação inline: 1º clique prepara, 2º executa, clicar fora/Esc cancela
    botaoRemover.addEventListener('click', (e) => {
      e.stopPropagation();
      if (botaoRemover.dataset.confirmar === '1') {
        deseguir(s, item);
        return;
      }
      botaoRemover.dataset.confirmar = '1';
      botaoRemover.textContent = 'Confirmar?';
      botaoRemover.classList.add('botao-mini-principal');
      const cancelar = () => {
        botaoRemover.dataset.confirmar = '';
        botaoRemover.textContent = 'Deixar de seguir';
        botaoRemover.classList.remove('botao-mini-principal');
        document.removeEventListener('click', cancelar);
      };
      setTimeout(() => document.addEventListener('click', cancelar), 0);
    });
    acoes.appendChild(botaoVer);
    acoes.appendChild(botaoRemover);
    item.appendChild(acoes);

    caixa.appendChild(item);
  }
}

async function deseguir(seguido, item) {
  try {
    const resposta = await fetch('/api/seguidos', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: seguido.id }),
    });
    const dados = await resposta.json();
    if (!resposta.ok) {
      mostrarToast(dados.erro || 'Falha ao deixar de seguir');
      return;
    }
    seguidosSet.delete(seguido.id);
    item.remove();
    listaSeguidos = listaSeguidos.filter((x) => x.id !== seguido.id);
    if (listaSeguidos.length === 0) renderSeguindo();
    if (filtroAutor && filtroAutor.id === seguido.id) {
      paginaTimeline = 0;
      filtroAutor = null;
    }
    carregarTimeline(false);
    mostrarToast('Você deixou de seguir ' + (seguido.nome || 'este vereador') + '.');
    pintarBotaoSeguir();
  } catch (erro) {
    mostrarToast('Erro: ' + erro.message);
  }
}

/* ===== Cartões compartilhados ===== */

/** URL base do SAPL da casa do usuário (ou da casa padrão). */
function urlSaplDaCasa() {
  if (usuarioCasa && usuarioCasa.url) {
    return usuarioCasa.url.replace(/\/+$/, '');
  }
  return 'https://sapl.novafriburgo.rj.leg.br';
}

/** Linha de ações de um projeto: selo de status (+ IA/copiar no feed). */
function criarAcoesProjeto(p, comIa) {
  const acoes = document.createElement('div');
  acoes.className = 'evento-acoes';

  const selo = document.createElement('span');
  selo.className = 'selo-status ' + (p.emTramitacao ? 'selo-tramitando' : 'selo-finalizado');
  selo.textContent = p.emTramitacao ? 'Em tramitação' : 'Finalizado';
  acoes.appendChild(selo);

  if (comIa) {
    const empurrar = document.createElement('span');
    empurrar.className = 'empurrar';
    acoes.appendChild(empurrar);

    const botaoCopiar = document.createElement('button');
    botaoCopiar.className = 'botao-mini';
    botaoCopiar.textContent = 'Copiar link';
    botaoCopiar.title = 'Copia o link do projeto no SAPL';
    botaoCopiar.addEventListener('click', async () => {
      const link = urlSaplDaCasa() + '/materia/' + p.idSapl;
      try {
        await navigator.clipboard.writeText(link);
        mostrarToast('Link copiado: ' + truncar(link, 40));
      } catch {
        mostrarToast(link);
      }
    });
    acoes.appendChild(botaoCopiar);

    // menu "Perguntar à IA"
    const menu = document.createElement('div');
    menu.className = 'menu-ia';
    const lista = document.createElement('div');
    lista.className = 'menu-ia-lista';
    lista.hidden = true;
    for (const ia of IAS) {
      const link = document.createElement('a');
      link.href = ia.url + encodeURIComponent(montarPromptIA(p));
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = ia.nome;
      lista.appendChild(link);
    }
    const botaoIa = document.createElement('button');
    botaoIa.className = 'botao-mini botao-mini-principal';
    botaoIa.textContent = 'Perguntar à IA';
    botaoIa.addEventListener('click', (e) => {
      e.stopPropagation();
      for (const outro of document.querySelectorAll('.menu-ia-lista')) {
        if (outro !== lista) outro.hidden = true;
      }
      lista.hidden = !lista.hidden;
    });
    menu.appendChild(botaoIa);
    menu.appendChild(lista);
    acoes.appendChild(menu);
  }
  return acoes;
}

/** Cartão de evento da linha do tempo (consulta.html). */
function criarCartaoEvento(p, comIa) {
  const quando = dataRelativa(p.data);
  const cartao = document.createElement('article');
  cartao.className = 'evento';
  cartao.innerHTML =
    '<div class="evento-meta">' + escapar(quando.curto) + ' · ' + escapar(p.tipo) + '</div>' +
    '<h3 class="evento-titulo">' + escapar(p.tipo) + ' nº ' + p.numero + '/' + p.ano + '</h3>' +
    '<p class="evento-ementa" title="' + escapar(quando.completa) + '">' +
    escapar(p.ementa || 'Sem ementa cadastrada.') + '</p>';
  cartao.appendChild(criarAcoesProjeto(p, comIa));
  return cartao;
}

/** Cartão-post do feed (timeline.html): autor + evento com IA/copiar. */
function criarCartaoPost(p) {
  const quando = dataRelativa(p.data);
  const cartao = document.createElement('article');
  cartao.className = 'cartao-post';

  const cabecalho = document.createElement('div');
  cabecalho.className = 'post-cabecalho';
  cabecalho.appendChild(criarAvatar(p.autorFoto, p.autor));
  const identidade = document.createElement('div');
  const autor = document.createElement('a');
  autor.className = 'post-autor';
  autor.href = 'consulta.html?id=' + (p.autorId || '');
  autor.textContent = p.autor || 'Vereador';
  const quandoEl = document.createElement('span');
  quandoEl.className = 'post-quando';
  quandoEl.title = quando.completa;
  quandoEl.textContent = quando.curto;
  identidade.appendChild(autor);
  identidade.appendChild(quandoEl);
  cabecalho.appendChild(identidade);
  cartao.appendChild(cabecalho);

  const titulo = document.createElement('h3');
  titulo.className = 'post-titulo';
  titulo.textContent = p.tipo + ' nº ' + p.numero + '/' + p.ano;
  cartao.appendChild(titulo);

  const ementa = document.createElement('p');
  ementa.className = 'post-ementa';
  ementa.textContent = p.ementa || 'Sem ementa cadastrada.';
  cartao.appendChild(ementa);

  cartao.appendChild(criarAcoesProjeto(p, true));
  return cartao;
}

/** Prompt em pt-BR para as IAs, truncado pra caber na URL. */
function montarPromptIA(p) {
  const cidade = usuarioCasa && usuarioCasa.nome ? usuarioCasa.nome : 'Nova Friburgo';
  const quando = p.data ? ', apresentado em ' + dataRelativa(p.data).completa : '';
  const situacao = p.emTramitacao ? 'em tramitação' : 'finalizado';
  const prompt =
    'Explique em linguagem simples o projeto legislativo ' + p.tipo + ' nº ' + p.numero +
    '/' + p.ano + ' da Câmara Municipal de ' + cidade + ', de autoria de ' + p.autor +
    quando + ', atualmente ' + situacao + '. Ementa: "' + truncar(p.ementa, 500) +
    '". Explique o que o projeto propõe e o possível impacto para o cidadão de ' + cidade + '.';
  return truncar(prompt, 1500);
}

/** Caixa de erro com "Tentar novamente" (usada na consulta e na timeline). */
function renderErroProjetos(container, mensagem, retry) {
  const caixa = document.createElement('div');
  caixa.className = 'caixa-erro';
  const texto = document.createElement('p');
  texto.textContent = 'Erro: ' + mensagem;
  const botao = document.createElement('button');
  botao.className = 'botao-mini botao-mini-principal';
  botao.textContent = 'Tentar novamente';
  botao.addEventListener('click', () => {
    caixa.remove();
    retry();
  });
  caixa.appendChild(texto);
  caixa.appendChild(botao);
  container.appendChild(caixa);
}
