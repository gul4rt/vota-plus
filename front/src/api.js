/* Camada de API: todo fetch passa por aqui. Erros de negócio chegam como
   Error com .status, mensagem vinda do {"erro": "..."} do servidor. */

async function pedirJson(url, opcoes = {}) {
  const resposta = await fetch(url, opcoes);
  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok) {
    const erro = new Error(dados.erro || 'Falha na operação');
    erro.status = resposta.status;
    throw erro;
  }
  return dados;
}

function postar(url, corpo) {
  return pedirJson(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
}

export const api = {
  /** Sessão atual; null = anônimo (401 é resposta esperada, não erro). */
  eu: () => pedirJson('/api/eu').catch(() => null),
  casas: () => pedirJson('/api/casas?q='),
  login: (nome, senha) => postar('/api/login', { nome, senha }),
  registrar: (nome, senha, casaId) => postar('/api/registrar', { nome, senha, casaId }),
  logout: () => fetch('/api/logout', { method: 'POST' }),
  recuperar: (nome, codigo, novaSenha) => postar('/api/recuperar', { nome, codigo, novaSenha }),
  trocarCidade: (casaId) => postar('/api/eu/cidade', { casaId }),
  trocarSenha: (senhaAtual, novaSenha) => postar('/api/eu/senha', { senhaAtual, novaSenha }),
  vereadores: (nome) => pedirJson('/api/vereadores?nome=' + encodeURIComponent(nome)),
  vereador: (id) => pedirJson('/api/vereador?id=' + id),
  projetos: (id) => pedirJson('/api/projetos?id=' + id),
  /** Resolve o link compartilhável; recusa projeto de outra casa. */
  projetoCompartilhado: (idSapl, casa) =>
    pedirJson('/api/projeto?idSapl=' + idSapl + (casa ? '&casa=' + casa : '')),
  seguidos: () => pedirJson('/api/seguidos'),
  seguir: (id) => postar('/api/seguidos', { id }),
  deixarDeSeguir: (id) => pedirJson('/api/seguidos', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  }),
  /** Feed do espelho; autor = id de parlamentar, tema = LIKE na ementa. */
  timeline: (pagina, autorId, tema) => {
    let url = '/api/timeline?pagina=' + pagina;
    if (autorId) url += '&autor=' + autorId;
    if (tema) url += '&tema=' + encodeURIComponent(tema);
    return pedirJson(url);
  },
  /** Panorama da casa inteira (pode custar ~1 min na casa fria — SWR). */
  cidade: () => pedirJson('/api/cidade'),
};
