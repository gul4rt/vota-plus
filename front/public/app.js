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
let usuarioCasa = null; // {id, nome, uf, url} da casa do usuário (null = sem cidade)
const botaoEntrar = document.getElementById('botao-entrar');
const botaoSair = document.getElementById('botao-sair');
const fundoModal = document.getElementById('fundo-modal');
const botaoFecharModal = document.getElementById('botao-fechar-modal');
const modalStatus = document.getElementById('modal-status');
const formEntrar = document.getElementById('form-entrar');
const formRegistrar = document.getElementById('form-registrar');
const menuContaLista = document.getElementById('menu-conta-lista');
const formTrocarCidade = document.getElementById('form-trocar-cidade');
const formTrocarSenha = document.getElementById('form-trocar-senha');
const formRecuperar = document.getElementById('form-recuperar');
const painelCodigo = document.getElementById('painel-codigo');

if (botaoEntrar && botaoSair && fundoModal && botaoFecharModal
    && formEntrar && formRegistrar && menuContaLista
    && formTrocarCidade && formTrocarSenha
    && formRecuperar && painelCodigo) {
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
    const casaSelecionada = document.getElementById('registrar-casa').value;
    if (casaSelecionada) {
      corpo.casaId = parseInt(casaSelecionada, 10);
    }
    await submeterConta('/api/registrar', corpo);
  });

  // Menu de cidades: só casas com SAPL confirmado no ar (Goal 5).
  // Carrega uma vez quando o modal é montado.
  buscarCasas();

  botaoSair.addEventListener('click', async () => {
    try {
      await fetch('/api/logout', { method: 'POST' });
    } finally {
      atualizarNav(null, null);
      mostrarToast('Sessão encerrada.');
    }
  });

  // "Sair" dentro do card do menu (aparece só no mobile — no desktop o
  // logout é o botão de texto na navbar)
  const itemSair = document.getElementById('item-sair');
  if (itemSair) {
    itemSair.addEventListener('click', async () => {
      menuContaLista.hidden = true;
      try {
        await fetch('/api/logout', { method: 'POST' });
      } finally {
        atualizarNav(null, null);
        mostrarToast('Sessão encerrada.');
      }
    });
  }

  // menu da conta logada (abaixo do nome na navbar)
  navUsuario.addEventListener('click', (e) => {
    e.stopPropagation();
    menuContaLista.hidden = !menuContaLista.hidden;
  });
  document.addEventListener('click', (e) => {
    if (!menuContaLista.hidden && !e.target.closest('.menu-conta')) {
      menuContaLista.hidden = true;
    }
  });
  document.getElementById('item-trocar-cidade').addEventListener('click', () => {
    menuContaLista.hidden = true;
    abrirModal('cidade');
  });
  document.getElementById('item-trocar-senha').addEventListener('click', () => {
    menuContaLista.hidden = true;
    abrirModal('senha');
  });

  // fluxo "Esqueci minha senha": nome + código de recuperação + senha nova
  document.getElementById('link-esqueci').addEventListener('click', () => {
    formEntrar.hidden = true;
    formRegistrar.hidden = true;
    formRecuperar.hidden = false;
    modalStatus.textContent = '';
    document.getElementById('recuperar-nome').focus();
  });
  document.getElementById('voltar-entrar').addEventListener('click', () => {
    formRecuperar.hidden = true;
    formEntrar.hidden = !!usuarioLogadoNome;
    formRegistrar.hidden = !!usuarioLogadoNome;
    modalStatus.textContent = '';
  });
  formRecuperar.addEventListener('submit', async (e) => {
    e.preventDefault();
    definirModalStatus('Enviando...', false);
    try {
      const resposta = await fetch('/api/recuperar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome: document.getElementById('recuperar-nome').value.trim(),
          codigo: document.getElementById('recuperar-codigo').value.trim(),
          novaSenha: document.getElementById('recuperar-senha').value,
        }),
      });
      const dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.erro || 'Falha na redefinição');
      document.getElementById('recuperar-codigo').value = '';
      document.getElementById('recuperar-senha').value = '';
      if (dados.codigoRecuperacao) {
        // o reset consome o código antigo e nasce um novo — mostrado UMA vez
        mostrarCodigo(dados.codigoRecuperacao);
        mostrarToast('Senha redefinida! Guarde o novo código.');
      } else {
        formRecuperar.hidden = true;
        formEntrar.hidden = false;
        definirModalStatus('Senha redefinida! Entre com a nova senha.', false);
      }
    } catch (erro) {
      definirModalStatus('Erro: ' + erro.message, true);
    }
  });
  document.getElementById('botao-copiar-codigo').addEventListener('click', async () => {
    const codigo = document.getElementById('codigo-exibido').textContent;
    try {
      await navigator.clipboard.writeText(codigo);
      mostrarToast('Código copiado.');
    } catch {
      mostrarToast(codigo);
    }
  });
  document.getElementById('botao-codigo-fechar').addEventListener('click', () => {
    fecharModal();
    mostrarToast('Guarde o código — ele não será mostrado de novo.');
  });

  formTrocarCidade.addEventListener('submit', async (e) => {
    e.preventDefault();
    const casaSelecionada = document.getElementById('trocar-casa').value;
    if (!casaSelecionada) {
      definirModalStatus('Escolha a nova cidade.', true);
      return;
    }
    definirModalStatus('Salvando...', false);
    try {
      const resposta = await fetch('/api/eu/cidade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ casaId: parseInt(casaSelecionada, 10) }),
      });
      const dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.erro || 'Erro ao trocar cidade');
      fecharModal();
      atualizarNav(dados.nome, dados.casa);
      mostrarToast('Cidade atualizada! A timeline muda com você.');
    } catch (erro) {
      definirModalStatus('Erro: ' + erro.message, true);
    }
  });

  formTrocarSenha.addEventListener('submit', async (e) => {
    e.preventDefault();
    const senhaAtual = document.getElementById('senha-atual').value;
    const novaSenha = document.getElementById('senha-nova').value;
    definirModalStatus('Salvando...', false);
    try {
      const resposta = await fetch('/api/eu/senha', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senhaAtual, novaSenha }),
      });
      const dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.erro || 'Erro ao trocar senha');
      fecharModal();
      mostrarToast('Senha atualizada!');
    } catch (erro) {
      definirModalStatus('Erro: ' + erro.message, true);
    }
  });
}

async function buscarCasas() {
  const menu = document.getElementById('registrar-casa');
  if (!menu) return;
  const menuTroca = document.getElementById('trocar-casa');
  try {
    const resposta = await fetch('/api/casas?q=');
    if (!resposta.ok) return;
    const dados = await resposta.json();
    // preserva as opções padrão; adiciona as casas vivas em ordem alfabética
    for (const casa of dados) {
      const op = document.createElement('option');
      op.value = casa.id;
      op.textContent = casa.nome + ' (' + casa.uf + ')';
      menu.appendChild(op.cloneNode(true));
      if (menuTroca) menuTroca.appendChild(op);
    }
  } catch {
    /* menu é opcional; falha não bloqueia o cadastro */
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
    if (dados.codigoRecuperacao) {
      // cadastro: sessão ativa, mas o modal fica aberto mostrando o código —
      // é a única vez (fechar = "guardei")
      atualizarNav(dados.nome, dados.casa);
      mostrarCodigo(dados.codigoRecuperacao);
    } else {
      fecharModal();
      atualizarNav(dados.nome, dados.casa);
    }
    mostrarToast(url.endsWith('registrar') ? 'Conta criada!' : 'Bem-vindo(a), ' + dados.nome + '!');
  } catch (erro) {
    definirModalStatus('Erro: ' + erro.message, true);
  }
}

/** Abre o modal no modo pedido: 'conta' (anônimo), 'cidade' ou 'senha' (logado). */
function abrirModal(modo) {
  const logado = !!usuarioLogadoNome;
  formEntrar.hidden = logado;
  formRegistrar.hidden = logado;
  formTrocarCidade.hidden = !(logado && modo === 'cidade');
  formTrocarSenha.hidden = !(logado && modo === 'senha');
  formRecuperar.hidden = true;
  painelCodigo.hidden = true;
  fundoModal.hidden = false;
  modalStatus.textContent = '';
  const alvo = modo === 'cidade' ? document.getElementById('trocar-casa')
    : modo === 'senha' ? document.getElementById('senha-atual')
      : document.getElementById('entrar-nome');
  if (alvo) alvo.focus();
}

/** Mostra o código de recuperação no lugar dos formulários (cadastro e
    "gerar código" do menu). O código só se vê nesta tela. */
function mostrarCodigo(codigo) {
  formEntrar.hidden = true;
  formRegistrar.hidden = true;
  formTrocarCidade.hidden = true;
  formTrocarSenha.hidden = true;
  formRecuperar.hidden = true;
  painelCodigo.hidden = false;
  modalStatus.textContent = '';
  document.getElementById('codigo-exibido').textContent = codigo;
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
  // a timeline é área de conta: o link só existe para quem está autenticado
  const linkTimeline = document.querySelector('.nav-links a[href="timeline.html"]');
  if (linkTimeline) linkTimeline.hidden = !logado;
  const linkInsights = document.querySelector('.nav-links a[href="insights.html"]');
  if (linkInsights) linkInsights.hidden = !logado;
  atualizarInsights();
  if (menuContaLista) menuContaLista.hidden = true;
  if (logado) {
    navUsuario.textContent = '';
    // ícone de usuário + nome (clica e abre o card da conta)
    const ICONE_USUARIO =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>' +
      '<circle cx="12" cy="7" r="4"></circle></svg>';
    navUsuario.innerHTML = ICONE_USUARIO; // conteúdo estático, sem dado externo
    const forte = document.createElement('strong');
    forte.textContent = nome;
    navUsuario.appendChild(forte);
    document.getElementById('menu-conta-nome').textContent = nome;
    document.getElementById('menu-conta-cidade').textContent =
      casa ? casa.nome + ' · ' + casa.uf : 'Sem cidade definida';
  }
  recarregarSeguidos();
  recarregarTimeline();
  atualizarBloqueioConsulta();
}

/* Consulta exige login: sem conta não há casa definida, e a casa padrão
   deixou de ser o rosto do site. Esconde a busca, mostra a caixa com CTA. */
function atualizarBloqueioConsulta() {
  const caixa = document.getElementById('bloqueio-consulta');
  if (!caixa) return; // página sem consulta
  const anonimo = !usuarioLogadoNome;
  caixa.hidden = !anonimo;
  document.getElementById('form-busca').hidden = anonimo;
  document.getElementById('status').hidden = anonimo;
  if (anonimo) {
    document.getElementById('lista-vereadores').innerHTML = '';
    document.getElementById('carregando').hidden = true;
    // deep-link ?id= aberto sem conta não tem de onde virar detalhe
    if (estadoDetalhe && !estadoDetalhe.hidden) {
      estadoDetalhe.hidden = true;
      estadoBusca.hidden = false;
      history.replaceState(null, '', 'consulta.html');
    }
  }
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

  // CTAs da caixa de bloqueio abrem o mesmo modal de conta
  const botaoBloqueioEntrar = document.getElementById('botao-bloqueio-entrar');
  const botaoBloqueioCriar = document.getElementById('botao-bloqueio-criar');
  if (botaoBloqueioEntrar) botaoBloqueioEntrar.addEventListener('click', () => abrirModal());
  if (botaoBloqueioCriar) botaoBloqueioCriar.addEventListener('click', () => abrirModal());

  document.getElementById('filtro-ano').addEventListener('change', () => renderProjetos());
  document.getElementById('filtro-tipo').addEventListener('change', () => renderProjetos());
  // pesquisa por tema no detalhe: filtra a ementa NO CLIENTE (os projetos já
  // vieram do SAPL) — instantâneo, e o Panorama reage junto (mesmo recorte)
  const campoTemaDetalhe = document.getElementById('filtro-tema-detalhe');
  if (campoTemaDetalhe) {
    campoTemaDetalhe.addEventListener('input', () => renderProjetos());
  }

  // consulta.html?id=N abre direto no detalhe (usado pela seção Seguindo)
  const idDaUrl = new URLSearchParams(location.search).get('id');
  if (idDaUrl && /^\d+$/.test(idDaUrl)) {
    abrirDetalhe(parseInt(idDaUrl, 10));
  }

  // consulta.html?projeto=<idSapl>&casa=<casaId> abre o detalhe do autor
  // destacando o projeto (link do botão "Copiar link")
  const params = new URLSearchParams(location.search);
  const projetoDaUrl = params.get('projeto');
  const casaDaUrl = params.get('casa');
  if (projetoDaUrl && /^\d+$/.test(projetoDaUrl)) {
    const casaValida = casaDaUrl && /^\d+$/.test(casaDaUrl) ? casaDaUrl : '';
    abrirProjetoCompartilhado(parseInt(projetoDaUrl, 10), casaValida);
  }
}

let projetoDestacar = null; // idSapl do deep-link ?projeto= aguardando o render

/** Resolve ?projeto= para o autor (espelho/fallback no servidor) e abre o detalhe. */
async function abrirProjetoCompartilhado(idSapl, casaNoLink) {
  try {
    const resposta = await fetch('/api/projeto?idSapl=' + idSapl
      + (casaNoLink ? '&casa=' + casaNoLink : ''));
    const dados = await resposta.json();
    if (!resposta.ok) throw new Error(dados.erro || 'Projeto não encontrado');
    projetoDestacar = idSapl;
    abrirDetalhe(dados.autorId);
  } catch (erro) {
    mostrarToast(erro.message);
  }
}

/** Se um deep-link ?projeto= está pendente, rola até o cartão e o destaca. */
function destacarProjetoSePendente() {
  if (!projetoDestacar) return;
  const alvo = document.querySelector(
    '#lista-projetos [data-id-sapl="' + projetoDestacar + '"]');
  if (!alvo) return; // projeto fora do recorte dos filtros — nada a fazer
  projetoDestacar = null;
  alvo.scrollIntoView({ block: 'center' });
  alvo.classList.add('evento-destaque');
}

// CTAs do insights (fora do guard da consulta: vivem na página deles)
const bloqueioInsights = document.getElementById('bloqueio-insights');
if (bloqueioInsights) {
  document.getElementById('botao-insights-entrar')
    .addEventListener('click', () => abrirModal());
  document.getElementById('botao-insights-criar')
    .addEventListener('click', () => abrirModal());
  document.getElementById('botao-insights-cidade')
    .addEventListener('click', () => abrirModal('cidade'));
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
  const painelEstatisticas = document.getElementById('painel-estatisticas');
  if (painelEstatisticas) painelEstatisticas.hidden = true;
  esconderTooltip();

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
  const nomeCasa = v.casa && v.casa.nome;
  partes.push('Vereador(a)');
  if (nomeCasa) partes.push('Câmara Municipal de ' + nomeCasa);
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

  // infos: só contato — partido e mandato já estão na linha-meta acima,
  // repetir as duas na mesma tela era ruído (dedup, nov/2026)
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
  // cada vereador aberto começa sem recorte — inclusive a pesquisa por tema
  const campoTemaDetalhe = document.getElementById('filtro-tema-detalhe');
  if (campoTemaDetalhe) campoTemaDetalhe.value = '';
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
  const campoTemaDetalhe = document.getElementById('filtro-tema-detalhe');
  const tema = campoTemaDetalhe ? campoTemaDetalhe.value.trim().toLowerCase() : '';
  const filtrados = projetosAtual.filter((p) =>
    (!ano || String(p.ano) === ano) && (!tipo || p.tipo === tipo) &&
    (!tema || (p.ementa || '').toLowerCase().includes(tema)));

  // o panorama reflete o mesmo recorte dos filtros que a timeline abaixo
  renderEstatisticas(filtrados);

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
    lista.appendChild(criarCartaoEvento(p, true));
  }
  destacarProjetoSePendente();
}

/* ===== Panorama da atuação (estatísticas no detalhe) =====
   SVG/DOM puros, sem biblioteca (decisão de projeto nº 1). Toda seção
   guardada por if (el) — app.js roda nas 4 páginas. Todos os valores
   também ficam visíveis sem hover (rótulos na marca + visão em tabela);
   o tooltip só complementa, e todo texto entra por textContent. */

/* o tooltip só existe na consulta.html — buscar na hora evita usar o elemento
   antes da inicialização (TDZ) quando abrirDetalhe roda no carregamento */
function tooltipGraficoEl() {
  return document.getElementById('tooltip-grafico');
}

function mostrarTooltip(valor, rotulo, x, y) {
  const tooltipGrafico = tooltipGraficoEl();
  if (!tooltipGrafico) return;
  tooltipGrafico.innerHTML = '';
  const forte = document.createElement('strong');
  forte.textContent = valor;
  tooltipGrafico.appendChild(forte);
  tooltipGrafico.appendChild(document.createTextNode(' ' + rotulo));
  tooltipGrafico.hidden = false;
  const largura = tooltipGrafico.offsetWidth || 140;
  tooltipGrafico.style.left = Math.min(x + 12, window.innerWidth - largura - 12) + 'px';
  tooltipGrafico.style.top = (y + 14) + 'px';
}

function esconderTooltip() {
  const tooltipGrafico = tooltipGraficoEl();
  if (tooltipGrafico) tooltipGrafico.hidden = true;
}

/* média nacional de projetos por vereador/ano — cálculo próprio (hardcoded,
   não é dinâmico) a partir de amostra aleatória de 31 câmaras com SAPL do
   Interlegis: projetos dos tipos PLO/PLC/PDL/PRL/PEMLO de 2025 divididos
   pelas cadeiras da legislatura atual de cada casa (média simples = 4,9 ≈ 5;
   mediana 1,3 — a distribuição é bimodal: muitas casas têm SAPL mas não
   registram produção, e contam como zero). 2025 e não outro ano porque é
   o ano completo mais recente DENTRO da legislatura atual (2025–2028),
   o mesmo período do denominador. */
const MEDIA_NACIONAL_ANUAL = 5;

let porAnoAtual = null; // último recorte por ano, p/ redesenhar no checkbox

const chkMedia = document.getElementById('chk-media');
if (chkMedia) {
  chkMedia.addEventListener('change', () => {
    const fonte = document.getElementById('fonte-media');
    if (fonte) fonte.hidden = !chkMedia.checked;
    if (porAnoAtual) renderGraficoAnos(porAnoAtual, chkMedia.checked);
  });
}

function plural(n, palavra) {
  return n + ' ' + palavra + (n === 1 ? '' : 's');
}

function contarPor(lista, chave) {
  const mapa = new Map();
  for (const item of lista) {
    const k = chave(item);
    mapa.set(k, (mapa.get(k) || 0) + 1);
  }
  return mapa;
}

function maiorValor(mapa) {
  let melhor = null;
  for (const [chave, valor] of mapa) {
    if (!melhor || valor > melhor.valor) melhor = { chave, valor };
  }
  return melhor;
}

function renderEstatisticas(filtrados) {
  const painel = document.getElementById('painel-estatisticas');
  if (!painel) return;
  if (filtrados.length === 0) {
    painel.hidden = true;
    esconderTooltip();
    return;
  }
  painel.hidden = false;

  const porAno = contarPor(filtrados, (p) => String(p.ano));
  porAnoAtual = porAno;
  const porTipo = contarPor(filtrados, (p) => p.tipo);
  const topoAno = maiorValor(porAno);
  const topoTipo = maiorValor(porTipo);

  const linha = document.getElementById('estatisticas-linha');
  linha.innerHTML = '';
  linha.appendChild(criarBlocoEstatistica('Total de projetos', String(filtrados.length), null));
  if (topoAno) {
    linha.appendChild(criarBlocoEstatistica('Ano mais ativo', topoAno.chave,
      plural(topoAno.valor, 'projeto')));
  }
  if (topoTipo) {
    linha.appendChild(criarBlocoEstatistica('Tipo mais comum', topoTipo.chave,
      plural(topoTipo.valor, 'projeto')));
  }

  const chkMedia = document.getElementById('chk-media');
  renderGraficoAnos(porAno, chkMedia ? chkMedia.checked : false);
  renderGraficoTipos(porTipo);
}

function criarBlocoEstatistica(rotulo, valor, sub) {
  const bloco = document.createElement('div');
  bloco.className = 'cartao-estatistica';
  const r = document.createElement('span');
  r.className = 'rotulo-estatistica';
  r.textContent = rotulo;
  const v = document.createElement('span');
  v.className = 'valor-estatistica';
  v.textContent = valor;
  bloco.appendChild(r);
  bloco.appendChild(v);
  if (sub) {
    const s = document.createElement('span');
    s.className = 'sub-estatistica';
    s.textContent = sub;
    bloco.appendChild(s);
  }
  return bloco;
}

/** Caminho de coluna com topo arredondado e base quadrada na linha do solo. */
function caminhoColuna(x, base, altura, larguraBarra) {
  const y = base - altura;
  const r = Math.min(4, larguraBarra / 2, altura);
  return 'M' + x + ',' + base +
    ' V' + (y + r) +
    ' Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
    ' H' + (x + larguraBarra - r) +
    ' Q' + (x + larguraBarra) + ',' + y + ' ' + (x + larguraBarra) + ',' + (y + r) +
    ' V' + base + ' Z';
}

/** Colunas por ano; com comMedia, barra cinza da média nacional ao lado. */
function renderGraficoAnos(porAno, comMedia) {
  const caixa = document.getElementById('grafico-anos');
  const tabela = document.getElementById('tabela-anos');
  if (!caixa) return;
  caixa.innerHTML = '';
  tabela.innerHTML = '';

  const anos = [...porAno.keys()].sort((a, b) => a - b);
  const valores = anos.map((a) => porAno.get(a));
  const maximo = Math.max(...valores, comMedia ? MEDIA_NACIONAL_ANUAL : 1, 1);
  const banda = 56;
  const topo = 22;
  const alturaPlot = 120;
  const base = topo + alturaPlot;
  const larguraBarra = Math.min(24, Math.round(banda * 0.6));
  // dois pontos: barra do vereador + barra da média, separados por 2px de superfície
  const larguraGrupo = comMedia ? larguraBarra * 2 + 2 : larguraBarra;
  const largura = Math.max(280, anos.length * banda);
  const alturaTotal = base + 26;
  const svgNS = 'http://www.w3.org/2000/svg';

  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 ' + largura + ' ' + alturaTotal);
  svg.setAttribute('role', 'img');
  svg.classList.add('svg-grafico');

  const solo = document.createElementNS(svgNS, 'line');
  solo.setAttribute('x1', '2');
  solo.setAttribute('x2', String(largura - 2));
  solo.setAttribute('y1', String(base));
  solo.setAttribute('y2', String(base));
  solo.classList.add('linha-base-grafico');
  svg.appendChild(solo);

  anos.forEach((ano, i) => {
    const valor = porAno.get(ano);
    const grupo = document.createElementNS(svgNS, 'g');
    grupo.classList.add('coluna-grafico');

    const criarBarra = (x, altura, classe) => {
      const barra = document.createElementNS(svgNS, 'path');
      barra.setAttribute('d', caminhoColuna(x, base, altura, larguraBarra));
      if (classe) barra.classList.add(classe);
      grupo.appendChild(barra);
    };

    const criarRotulo = (x, y, texto) => {
      const rotulo = document.createElementNS(svgNS, 'text');
      rotulo.setAttribute('x', String(x));
      rotulo.setAttribute('y', String(y));
      rotulo.setAttribute('text-anchor', 'middle');
      rotulo.textContent = texto;
      grupo.appendChild(rotulo);
    };

    const ligarAlvo = (x, larguraAlvo, rotuloCurto, rotuloCompleto) => {
      const alvo = document.createElementNS(svgNS, 'rect');
      alvo.setAttribute('x', String(x));
      alvo.setAttribute('y', '0');
      alvo.setAttribute('width', String(larguraAlvo));
      alvo.setAttribute('height', String(alturaTotal));
      alvo.setAttribute('fill', 'transparent');
      alvo.setAttribute('tabindex', '0');
      alvo.setAttribute('role', 'img');
      alvo.setAttribute('aria-label', rotuloCompleto);
      alvo.addEventListener('pointermove', (e) => {
        grupo.classList.add('ativo');
        mostrarTooltip(rotuloCurto[0], rotuloCurto[1], e.clientX, e.clientY);
      });
      alvo.addEventListener('pointerleave', () => {
        grupo.classList.remove('ativo');
        esconderTooltip();
      });
      alvo.addEventListener('focus', () => {
        grupo.classList.add('ativo');
        const caixaAlvo = alvo.getBoundingClientRect();
        mostrarTooltip(rotuloCurto[0], rotuloCurto[1],
          caixaAlvo.left + caixaAlvo.width / 2, caixaAlvo.top + caixaAlvo.height / 3);
      });
      alvo.addEventListener('blur', () => {
        grupo.classList.remove('ativo');
        esconderTooltip();
      });
      grupo.appendChild(alvo);
    };

    const inicioGrupo = banda * i + Math.round((banda - larguraGrupo) / 2);
    const alturaVereador = Math.max(2, Math.round((valor / maximo) * alturaPlot));
    criarBarra(inicioGrupo, alturaVereador, null);
    criarRotulo(inicioGrupo + larguraBarra / 2, base - alturaVereador - 6, String(valor));
    ligarAlvo(inicioGrupo, larguraBarra,
      [String(valor), 'projetos em ' + ano],
      plural(valor, 'projeto') + ' em ' + ano);

    if (comMedia) {
      const alturaMedia = Math.max(2,
        Math.round((MEDIA_NACIONAL_ANUAL / maximo) * alturaPlot));
      const xMedia = inicioGrupo + larguraBarra + 2;
      criarBarra(xMedia, alturaMedia, 'barra-media');
      criarRotulo(xMedia + larguraBarra / 2, base - alturaMedia - 6,
        String(MEDIA_NACIONAL_ANUAL));
      ligarAlvo(xMedia, larguraBarra,
        [String(MEDIA_NACIONAL_ANUAL), 'projetos/ano · média nacional'],
        'Média nacional: ' + MEDIA_NACIONAL_ANUAL + ' projetos por ano');
    }

    // ano no eixo, centrado na banda
    criarRotulo(banda * i + banda / 2, base + 18, ano);
    svg.appendChild(grupo);
  });

  caixa.appendChild(svg);

  if (comMedia) {
    const legenda = document.createElement('div');
    legenda.className = 'legenda-grafico';
    const criarItem = (cor, texto) => {
      const item = document.createElement('span');
      item.className = 'item-legenda';
      const amostra = document.createElement('span');
      amostra.className = 'amostra';
      amostra.style.background = cor;
      item.appendChild(amostra);
      item.appendChild(document.createTextNode(texto));
      legenda.appendChild(item);
    };
    criarItem('var(--grafico-cor)', 'Este vereador');
    criarItem('var(--grafico-suave)', 'Média nacional');
    caixa.prepend(legenda);
  }

  const cabecalhos = comMedia
    ? ['Ano', 'Projetos', 'Média nacional']
    : ['Ano', 'Projetos'];
  tabela.appendChild(criarTabela(cabecalhos,
    anos.map((a) => comMedia
      ? [a, String(porAno.get(a)), String(MEDIA_NACIONAL_ANUAL)]
      : [a, String(porAno.get(a))])));
}

/** Barras horizontais por tipo: rankeadas, uma cor só, valor na ponta. */
function renderGraficoTipos(porTipo) {
  renderBarrasHorizontais(porTipo, 'grafico-tipos', 'tabela-tipos',
    'do tipo ', 'Tipo', 'projetos');
}

/** Barras horizontais rotuladas — usada pelo Panorama do detalhe (por tipo)
    e pelo painel da cidade (por tipo e por vereador). Dados: Map chave→valor. */
function renderBarrasHorizontais(porMapa, caixaId, tabelaId,
                                 rotuloContexto, rotuloTabela, contextoTooltip) {
  const caixa = document.getElementById(caixaId);
  const tabela = document.getElementById(tabelaId);
  if (!caixa) return;
  caixa.innerHTML = '';
  tabela.innerHTML = '';

  const pares = [...porMapa.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const maximo = Math.max(...pares.map((t) => t[1]), 1);

  for (const [chave, valor] of pares) {
    const linha = document.createElement('div');
    linha.className = 'linha-barra-grafico';
    linha.setAttribute('tabindex', '0');
    linha.setAttribute('role', 'img');
    linha.setAttribute('aria-label', plural(valor, 'projeto') + ' ' + rotuloContexto + chave);

    const rotulo = document.createElement('span');
    rotulo.className = 'rotulo-barra-grafico';
    rotulo.textContent = chave;
    // nomes truncados por ellipsis continuam consultáveis; sigla ganha a
    // explicação do box de tipos (mapa só tem as 5 siglas — nome de
    // vereador sai sem sufixo)
    rotulo.title = descricaoDaSigla(chave) || chave;

    const trilho = document.createElement('span');
    trilho.className = 'trilho-barra-grafico';
    const barra = document.createElement('span');
    barra.className = 'barra-grafico';
    barra.style.width = Math.max(2, Math.round((valor / maximo) * 100)) + '%';
    trilho.appendChild(barra);

    const valorEl = document.createElement('span');
    valorEl.className = 'valor-barra-grafico';
    valorEl.textContent = String(valor);

    linha.appendChild(rotulo);
    linha.appendChild(trilho);
    linha.appendChild(valorEl);

    linha.addEventListener('pointermove', (e) => {
      linha.classList.add('ativo');
      mostrarTooltip(String(valor), contextoTooltip + ' · ' + chave, e.clientX, e.clientY);
    });
    linha.addEventListener('pointerleave', () => {
      linha.classList.remove('ativo');
      esconderTooltip();
    });
    linha.addEventListener('focus', () => {
      linha.classList.add('ativo');
      const caixaAlvo = linha.getBoundingClientRect();
      mostrarTooltip(String(valor), contextoTooltip + ' · ' + chave,
        caixaAlvo.left + caixaAlvo.width / 2, caixaAlvo.top + caixaAlvo.height / 2);
    });
    linha.addEventListener('blur', () => {
      linha.classList.remove('ativo');
      esconderTooltip();
    });
    caixa.appendChild(linha);
  }

  tabela.appendChild(criarTabela([rotuloTabela, 'Projetos'],
    pares.map(([chave, valor]) => [chave, String(valor)])));
}

function criarTabela(cabecalhos, linhas) {
  const tabela = document.createElement('table');
  const thead = document.createElement('thead');
  const trHead = document.createElement('tr');
  for (const h of cabecalhos) {
    const th = document.createElement('th');
    th.setAttribute('scope', 'col');
    th.textContent = h;
    trHead.appendChild(th);
  }
  thead.appendChild(trHead);
  const tbody = document.createElement('tbody');
  for (const valores of linhas) {
    const tr = document.createElement('tr');
    for (const valor of valores) {
      const td = document.createElement('td');
      td.textContent = valor;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  tabela.appendChild(thead);
  tabela.appendChild(tbody);
  return tabela;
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
let filtroTema = null; // texto da ementa quando o feed está filtrado por tema

if (feedEl && botaoMais) {
  botaoMais.addEventListener('click', () => carregarTimeline(true));
  // o carregamento inicial acontece via atualizarNav (checagem de sessão acima)

  // filtro por tema: busca textual na ementa (sai do espelho, é instantâneo);
  // submeter vazio limpa o recorte
  document.getElementById('form-tema').addEventListener('submit', (e) => {
    e.preventDefault();
    const texto = document.getElementById('filtro-tema').value.trim();
    filtroTema = texto.length > 0 ? texto : null;
    paginaTimeline = 0;
    carregarTimeline(false);
  });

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
  filtroTema = null;
  const campoTema = document.getElementById('filtro-tema');
  if (campoTema) campoTema.value = '';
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
  // sem texto de "carregando": o skeleton comunica — e o status vazio não
  // empurra os cartões (mantém a caixa Seguindo alinhada com o 1º cartão)
  botaoMais.disabled = true;
  if (!mais) {
    document.getElementById('skeleton-feed').hidden = false;
    feedEl.innerHTML = '';
    document.getElementById('erro-timeline').innerHTML = '';
  }
  try {
    let url = '/api/timeline?pagina=' + pagina;
    if (filtroAutor) url += '&autor=' + filtroAutor.id;
    if (filtroTema) url += '&tema=' + encodeURIComponent(filtroTema);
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
      feedEl.innerHTML = !usuarioLogadoNome
        ? '<div class="caixa-vazio">Entre na sua conta para ver a timeline.</div>'
        : (filtroAutor || filtroTema)
          ? '<div class="caixa-vazio">Nenhum projeto com esse recorte.</div>'
          : '<div class="caixa-vazio">Nada por aqui ainda. ' +
            '<a href="consulta.html">Encontre vereadores</a> para seguir e montar sua timeline.</div>';
    } else {
      // contador ("Exibindo 20 projeto(s)") era ruído de engenheiro; o único
      // contexto que ajuda é saber de quem é o feed quando está filtrado
      let contexto = '';
      if (filtroAutor && filtroTema) {
        contexto = 'Projetos de ' + filtroAutor.nome + ' com "' + filtroTema + '".';
      } else if (filtroAutor) {
        contexto = 'Projetos de ' + filtroAutor.nome + '.';
      } else if (filtroTema) {
        contexto = 'Projetos com "' + filtroTema + '" na ementa.';
      }
      statusTimeline.textContent = contexto;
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

/* ===== Insights (panorama da cidade em página própria, via /api/cidade) ===== */

let painelCidadeCasaId = null; // evita refetch da mesma casa durante a sessão

/** Estados da página insights: anônimo → bloqueio; sem cidade → aviso;
    com cidade → painel. Chamado pelo atualizarNav (roda em toda página). */
function atualizarInsights() {
  const painel = document.getElementById('painel-cidade');
  if (!painel) return; // página sem insights
  const bloqueio = document.getElementById('bloqueio-insights');
  const avisoSemCidade = document.getElementById('aviso-sem-cidade-insights');
  if (!usuarioLogadoNome) {
    painel.hidden = true;
    painelCidadeCasaId = null;
    if (bloqueio) bloqueio.hidden = false;
    if (avisoSemCidade) avisoSemCidade.hidden = true;
    return;
  }
  if (bloqueio) bloqueio.hidden = true;
  if (!usuarioCasa) {
    painel.hidden = true;
    if (avisoSemCidade) avisoSemCidade.hidden = false;
    return;
  }
  if (avisoSemCidade) avisoSemCidade.hidden = true;
  carregarPainelCidade();
}

async function carregarPainelCidade() {
  const painel = document.getElementById('painel-cidade');
  const statusEl = document.getElementById('status-painel-cidade');
  if (!painel || !usuarioCasa) return;
  if (painelCidadeCasaId === usuarioCasa.id && !painel.hidden) return;
  painelCidadeCasaId = usuarioCasa.id;
  painel.hidden = false;
  document.getElementById('painel-cidade-nome').textContent =
    usuarioCasa.nome + ' · ' + usuarioCasa.uf;
  statusEl.textContent =
    'Calculando o panorama da cidade… pode levar um minuto na primeira vez.';
  try {
    const resposta = await fetch('/api/cidade');
    const dados = await resposta.json();
    if (!resposta.ok) throw new Error(dados.erro || 'Erro ao calcular o panorama');
    if (dados.totalProjetos === 0) {
      statusEl.textContent =
        'A base do SAPL desta cidade não tem projetos dos tipos acompanhados pelo Vota+.';
      return;
    }
    statusEl.textContent = '';
    renderPainelCidade(dados);
  } catch (erro) {
    // página dedicada: o erro aparece no lugar, sem esconder a seção
    statusEl.textContent =
      'Não foi possível carregar o panorama agora. Tente recarregar a página.';
  }
}

function renderPainelCidade(dados) {
  const linha = document.getElementById('estatisticas-cidade-linha');
  linha.innerHTML = '';
  linha.appendChild(criarBlocoEstatistica('Total de projetos',
    String(dados.totalProjetos), 'na cidade'));
  linha.appendChild(criarBlocoEstatistica('Vereadores com projetos',
    String(dados.parlamentaresComProjeto), 'na base do SAPL'));
  if (dados.porTipo.length > 0) {
    linha.appendChild(criarBlocoEstatistica('Tipo mais comum',
      dados.porTipo[0].sigla, plural(dados.porTipo[0].total, 'projeto')));
  }
  const ranking = new Map(dados.ranking.map((r) => [r.nome, r.total]));
  renderBarrasHorizontais(ranking, 'grafico-cidade-vereador', 'tabela-cidade-vereador',
    'de ', 'Vereador', 'projetos');
  const porTipo = new Map(dados.porTipo.map((t) => [t.sigla, t.total]));
  renderBarrasHorizontais(porTipo, 'grafico-cidade-tipos', 'tabela-cidade-tipos',
    'do tipo ', 'Tipo', 'projetos');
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

/* O que cada sigla significa — MESMOS textos do box "O que significam
   PLO, PLC, PDL…?" no fim do detalhe (consulta.html). Usados só em tooltip
   (title) onde a sigla aparece desacompanhada: título do post no feed e
   gráfico por tipo do Insights. A explicação completa continua no box. */
const SIGLAS_DESCRICAO = {
  'PLO': 'Projeto de Lei Ordinária — lei comum do município, aprovada por maioria simples.',
  'PLC': 'Projeto de Lei Complementar — regula temas que a Lei Orgânica manda tratar com mais rigor, exigindo quórum maior.',
  'PDL': 'Projeto de Decreto Legislativo — assuntos de competência exclusiva da Câmara, sem sanção do prefeito (ex.: títulos honoríficos).',
  'PRL': 'Projeto de Resolução Legislativa — assuntos internos da Câmara, como regimento e organização.',
  'PEMLO': 'Proposta de Emenda à Lei Orgânica — altera a "constituição" do município, com quórum qualificado.',
};

function descricaoDaSigla(sigla) {
  return SIGLAS_DESCRICAO[sigla] || null;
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
    botaoCopiar.title = 'Copia o link do projeto no Vota+ (abre o detalhe do vereador no projeto)';
    botaoCopiar.addEventListener('click', async () => {
      // link interno com a casa de origem: quem é de outra cidade recebe
      // "projeto de outra cidade" em vez de abrir vereador errado (ids do
      // SAPL colidem entre instalações)
      const casaNoLink = usuarioCasa ? '&casa=' + usuarioCasa.id : '';
      const link = location.origin + '/consulta.html?projeto=' + p.idSapl + casaNoLink;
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
  cartao.dataset.idSapl = p.idSapl; // deep-link ?projeto= usa isso pra destacar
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
  const descricao = descricaoDaSigla(p.tipo);
  if (descricao) titulo.title = descricao; // sigla sem jargão no feed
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
  // a cidade certa é a do VEREADOR do projeto, não a do usuário logado:
  // no detalhe vem de v.casa (/api/vereador); no feed, cai para a casa do
  // usuário (o feed ainda não traz a casa do autor); sem cidade nenhuma,
  // o prompt fica genérico em vez de citar cidade errada
  const casaVereador = vereadorAtual && vereadorAtual.casa && vereadorAtual.casa.nome;
  const cidade = casaVereador || (usuarioCasa && usuarioCasa.nome) || null;
  // no detalhe da consulta o projeto não vem com autor — usa o vereador da página
  const autor = p.autor || (vereadorAtual && vereadorAtual.nome) || 'o vereador';
  const quando = p.data ? ', apresentado em ' + dataRelativa(p.data).completa : '';
  const situacao = p.emTramitacao ? 'em tramitação' : 'finalizado';
  const onde = cidade ? ' da Câmara Municipal de ' + cidade : ' de uma câmara municipal';
  const prompt =
    'Explique em linguagem simples o projeto legislativo ' + p.tipo + ' nº ' + p.numero +
    '/' + p.ano + onde + ', de autoria de ' + autor +
    quando + ', atualmente ' + situacao + '. Ementa: "' + truncar(p.ementa, 500) +
    '". Explique o que o projeto propõe e o possível impacto para o cidadão' +
    (cidade ? ' de ' + cidade : '') + '.';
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
