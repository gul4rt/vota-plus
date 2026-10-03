'use strict';

const campoNome = document.getElementById('campo-nome');
const botaoBuscar = document.getElementById('botao-buscar');
const statusEl = document.getElementById('status');
const carregando = document.getElementById('carregando');
const listaVereadores = document.getElementById('lista-vereadores');
const cartaoVereador = document.getElementById('cartao-vereador');
const tabela = document.getElementById('tabela-projetos');
const corpoTabela = document.getElementById('corpo-tabela');

document.getElementById('form-busca').addEventListener('submit', (e) => {
  e.preventDefault();
  buscarVereadores();
});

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
