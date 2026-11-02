'use strict';

const campoNome = document.getElementById('campo-nome');
const botaoBuscar = document.getElementById('botao-buscar');
const statusEl = document.getElementById('status');
const carregando = document.getElementById('carregando');
const listaVereadores = document.getElementById('lista-vereadores');
const cartaoVereador = document.getElementById('cartao-vereador');
const tabela = document.getElementById('tabela-projetos');
const corpoTabela = document.getElementById('corpo-tabela');

// Este arquivo roda em consulta.html e timeline.html: os elementos de busca
// só existem na consulta, então o wiring é condicional.
if (document.getElementById('form-busca')) {
  document.getElementById('form-busca').addEventListener('submit', (e) => {
    e.preventDefault();
    buscarVereadores();
  });
}

async function buscarVereadores() {
  const nome = campoNome.value.trim();
  if (!nome) {
    definirStatus('Digite o nome de um vereador.', false);
    return;
  }

  definirStatus('Buscando vereadores...', true);
  try {
    const resposta = await fetch('/api/vereadores?nome=' + encodeURIComponent(nome));
    const dados = await resposta.json();

    if (!resposta.ok) {
      throw new Error(dados.erro || 'Erro ao buscar vereadores');
    }
    if (dados.length === 0) {
      definirStatus('Nenhum vereador encontrado com "' + nome + '". Tente apenas parte do nome.', false);
      return;
    }
    if (dados.length === 1) {
      selecionarVereador(dados[0]);
    } else {
      definirStatus(
        'Encontrados ' + dados.length + ' vereadores. Clique em um para ver os projetos:', false);
      mostrarVereadores(dados);
    }
  } catch (erro) {
    definirStatus('Erro: ' + erro.message, true);
  }
}

function mostrarVereadores(vereadors) {
  listaVereadores.innerHTML = '';
  for (const v of vereadors) {
    const botao = document.createElement('button');
    botao.className = 'item-vereador';
    const miniFoto = criarFoto(v.foto, 'mini-foto');
    if (miniFoto) {
      botao.appendChild(miniFoto);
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
    botao.addEventListener('click', () => selecionarVereador(v));
    listaVereadores.appendChild(botao);
  }
}

async function selecionarVereador(vereador) {
  listaVereadores.innerHTML = '';
  definirStatus('Carregando dados de ' + vereador.nome + '...', true);

  try {
    const [respostaDetalhes, respostaProjetos] = await Promise.all([
      fetch('/api/vereador?id=' + vereador.id),
      fetch('/api/projetos?id=' + vereador.id),
    ]);
    const detalhes = await respostaDetalhes.json();
    const projetos = await respostaProjetos.json();

    if (!respostaDetalhes.ok) {
      throw new Error(detalhes.erro || 'Erro ao buscar dados do vereador');
    }
    if (!respostaProjetos.ok) {
      throw new Error(projetos.erro || 'Erro ao buscar projetos');
    }

    definirStatus(projetos.total + ' projeto(s) de ' + projetos.vereador + '.', false);
    preencherCartao(detalhes);
    preencherTabela(projetos.projetos);
  } catch (erro) {
    cartaoVereador.hidden = true;
    tabela.hidden = true;
    definirStatus('Erro: ' + erro.message, true);
  }
}

function preencherCartao(v) {
  document.getElementById('vereador-nome').textContent = v.nome;
  document.getElementById('vereador-nome-completo').textContent =
    v.nomeCompleto && v.nomeCompleto !== v.nome ? v.nomeCompleto : '';

  const topo = cartaoVereador.querySelector('.vereador-topo');
  const foto = topo.querySelector('.vereador-foto');
  if (v.foto) {
    foto.src = v.foto;
    foto.hidden = false;
  } else {
    foto.hidden = true;
  }

  const tags = document.getElementById('vereador-tags');
  tags.innerHTML = '';
  if (v.partido) tags.appendChild(criarTag(v.partido, 'tag-destaque'));
  if (v.mandato) tags.appendChild(criarTag('Mandato ' + v.mandato));
  tags.appendChild(criarTag(v.ativo ? 'Exercendo mandato' : 'Sem mandato atual',
    v.ativo ? 'tag-ativo' : ''));

  const dados = document.getElementById('vereador-dados');
  dados.innerHTML = '';
  adicionarDado(dados, 'E-mail', v.email);
  adicionarDado(dados, 'Telefone', v.telefone);

  const biografiaDetalhes = document.getElementById('vereador-biografia-detalhes');
  if (v.biografia) {
    document.getElementById('vereador-biografia').textContent = v.biografia;
    biografiaDetalhes.hidden = false;
    biografiaDetalhes.open = false;
  } else {
    biografiaDetalhes.hidden = true;
  }

  cartaoVereador.hidden = false;
  prepararBotaoSeguir(v.id);
}

function adicionarDado(lista, rotulo, valor) {
  if (!valor) return;
  const div = document.createElement('div');
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = rotulo;
  dd.textContent = valor;
  div.appendChild(dt);
  div.appendChild(dd);
  lista.appendChild(div);
}

function criarTag(texto, classeExtra) {
  const tag = document.createElement('span');
  tag.className = 'tag' + (classeExtra ? ' ' + classeExtra : '');
  tag.textContent = texto;
  return tag;
}

function criarFoto(url, classe) {
  const img = document.createElement('img');
  img.className = classe || '';
  img.alt = '';
  if (url) {
    img.src = url;
  } else {
    img.remove(); // sem foto: não mostra imagem
    return null;
  }
  return img;
}

function preencherTabela(projetos) {
  corpoTabela.innerHTML = '';
  for (const p of projetos) {
    const linha = document.createElement('tr');
    linha.innerHTML =
      '<td>' + escapar(p.tipo) + '</td>' +
      '<td>' + p.numero + '/' + p.ano + '</td>' +
      '<td>' + escapar(p.data || '-') + '</td>' +
      '<td class="col-ementa">' + escapar(p.ementa) + '</td>' +
      '<td class="celula-status"><span class="' +
      (p.emTramitacao ? 'status-tramitando' : 'status-finalizado') + '">' +
      (p.emTramitacao ? 'Em tramitação' : 'Finalizado') + '</span></td>';
    corpoTabela.appendChild(linha);
  }
  tabela.hidden = projetos.length === 0;
  if (projetos.length === 0) {
    definirStatus(
      'Nenhum projeto dos tipos PLO, PLC, PDL, PRL ou PEMLO encontrado para este vereador.', false);
  }
}

function escapar(texto) {
  const div = document.createElement('div');
  div.textContent = texto ?? '';
  return div.innerHTML;
}

function definirStatus(mensagem, ocupado) {
  statusEl.textContent = mensagem;
  statusEl.classList.toggle('erro', mensagem.startsWith('Erro'));
  botaoBuscar.disabled = ocupado;
  carregando.hidden = !ocupado;
  if (ocupado) {
    cartaoVereador.hidden = true;
    tabela.hidden = true;
    listaVereadores.innerHTML = '';
    corpoTabela.innerHTML = '';
  }
}

// ===== Conta e sessão =====

const navUsuario = document.getElementById('nav-usuario');
let usuarioLogadoNome = null;
const botaoEntrar = document.getElementById('botao-entrar');
const botaoSair = document.getElementById('botao-sair');
const fundoModal = document.getElementById('fundo-modal');
const botaoFecharModal = document.getElementById('botao-fechar-modal');
const modalStatus = document.getElementById('modal-status');
const formEntrar = document.getElementById('form-entrar');
const formRegistrar = document.getElementById('form-registrar');

// O nav-conta e o modal existem nas duas páginas; a guarda evita o script
// inteiro morrer se algum dia uma página carregar app.js sem eles
if (botaoEntrar && botaoSair && fundoModal && botaoFecharModal
    && formEntrar && formRegistrar) {
  botaoEntrar.addEventListener('click', () => abrirModal(false));
  botaoFecharModal.addEventListener('click', fecharModal);
  fundoModal.addEventListener('click', (e) => {
    if (e.target === fundoModal) fecharModal(); // clique fora do cartão fecha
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
    await submeterConta('/api/registrar', {
      nome: document.getElementById('registrar-nome').value.trim(),
      senha: document.getElementById('registrar-senha').value,
    });
  });

  botaoSair.addEventListener('click', async () => {
    try {
      await fetch('/api/logout', { method: 'POST' });
    } finally {
      atualizarNav(null);
    }
  });
}

// Verifica a sessão ao abrir a página
(async () => {
  try {
    const resposta = await fetch('/api/eu');
    if (resposta.ok) {
      atualizarNav((await resposta.json()).nome);
    } else {
      atualizarNav(null);
    }
  } catch {
    atualizarNav(null);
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
    atualizarNav(dados.nome);
  } catch (erro) {
    definirModalStatus('Erro: ' + erro.message, true);
  }
}

function abrirModal(mostrandoErro) {
  fundoModal.hidden = false;
  modalStatus.textContent = '';
  if (!mostrandoErro) {
    document.getElementById('entrar-nome').focus();
  }
}

function fecharModal() {
  fundoModal.hidden = true;
}

function definirModalStatus(mensagem, erro) {
  modalStatus.textContent = mensagem;
  modalStatus.classList.toggle('erro', erro);
}

function atualizarNav(nome) {
  if (!botaoEntrar || !botaoSair || !navUsuario) return; // página sem nav-conta
  const logado = !!nome;
  usuarioLogadoNome = logado ? nome : null;
  botaoEntrar.hidden = logado;
  botaoSair.hidden = !logado;
  navUsuario.hidden = !logado;
  if (logado) {
    // textContent (não innerHTML): o nome vem de fora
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

// ===== Seguir vereador =====

const botaoSeguir = document.getElementById('botao-seguir');
const seguidosSet = new Set(); // ids dos vereadores que o usuário logado segue
let vereadorAtualId = null;

// O botão só existe na consulta.html: sem esta guarda, o addEventListener
// estoura na timeline e mata o script inteiro (timeline para de carregar)
if (botaoSeguir) {
  botaoSeguir.addEventListener('click', async () => {
    if (!usuarioLogadoNome) {
      abrirModal(false); // precisa estar logado para seguir
      return;
    }
    if (vereadorAtualId == null) {
      return;
    }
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
        definirStatus('Erro: ' + (dados.erro || 'Falha ao atualizar seguimento'), true);
        return;
      }
      if (seguindo) {
        seguidosSet.delete(vereadorAtualId);
      } else {
        seguidosSet.add(vereadorAtualId);
        definirStatus('Seguindo! A timeline deste vereador será montada em instantes.', false);
      }
      pintarBotaoSeguir();
    } catch (erro) {
      definirStatus('Erro: ' + erro.message, true);
    } finally {
      botaoSeguir.disabled = false;
    }
  });
}

// Chamado no preencherCartao: mostra o estado certo do botão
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
    // sem lista, o botão mostra "Seguir" e o POST corrige no servidor
  }
  pintarBotaoSeguir();
}

// ===== Timeline =====
const statusTimeline = document.getElementById('status-timeline');
const tabelaTimeline = document.getElementById('tabela-timeline');
const corpoTimeline = document.getElementById('corpo-timeline');
const botaoMais = document.getElementById('botao-mais');
let paginaTimeline = 0;

if (botaoMais) {
  botaoMais.addEventListener('click', () => carregarTimeline(true));
}

async function recarregarTimeline() {
  if (!corpoTimeline) return; // página sem timeline
  paginaTimeline = 0;
  corpoTimeline.innerHTML = '';
  tabelaTimeline.hidden = true;
  botaoMais.hidden = true;
  if (!usuarioLogadoNome) {
    definirStatusTimeline(
      'Entre na sua conta para ver a timeline dos vereadores que você segue.', false);
    return;
  }
  await carregarTimeline(false);
}

async function carregarTimeline(mais) {
  const pagina = paginaTimeline + 1;
  definirStatusTimeline('Carregando...', false);
  botaoMais.disabled = true;
  try {
    const resposta = await fetch('/api/timeline?pagina=' + pagina);
    const dados = await resposta.json();
    if (!resposta.ok) {
      throw new Error(dados.erro || 'Erro ao carregar a timeline');
    }
    if (!mais) {
      corpoTimeline.innerHTML = '';
    }
    paginaTimeline = pagina;
    for (const p of dados.projetos) {
      adicionarLinhaTimeline(p);
    }
    tabelaTimeline.hidden = corpoTimeline.rows.length === 0;
    if (corpoTimeline.rows.length === 0) {
      definirStatusTimeline(
        'Nada por aqui ainda. Siga vereadores na Consulta para montar sua timeline.', false);
    } else {
      definirStatusTimeline(
        'Exibindo ' + corpoTimeline.rows.length + ' projeto(s).', false);
    }
    botaoMais.hidden = !dados.temMais;
  } catch (erro) {
    definirStatusTimeline('Erro: ' + erro.message, true);
  } finally {
    botaoMais.disabled = false;
  }
}

function adicionarLinhaTimeline(p) {
  const linha = document.createElement('tr');
  linha.innerHTML =
    '<td>' + escapar(p.autor) + '</td>' +
    '<td>' + escapar(p.tipo) + '</td>' +
    '<td>' + p.numero + '/' + p.ano + '</td>' +
    '<td>' + escapar(p.data || '-') + '</td>' +
    '<td class="col-ementa">' + escapar(p.ementa) + '</td>' +
    '<td class="celula-status"><span class="' +
    (p.emTramitacao ? 'status-tramitando' : 'status-finalizado') + '">' +
    (p.emTramitacao ? 'Em tramitação' : 'Finalizado') + '</span></td>';
  corpoTimeline.appendChild(linha);
}

function definirStatusTimeline(mensagem, erro) {
  statusTimeline.textContent = mensagem;
  statusTimeline.classList.toggle('erro', erro);
}
