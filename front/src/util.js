/* Utilitários compartilhados (portados do app.js legado, sem mudança de
   comportamento). React escapa texto por padrão — escapar() não existe mais. */

/* IAs com prompt por parâmetro de URL (verificado em nov/2026).
   Gemini ficou fora: não tem ?q= suportado. Claude preenche sem enviar. */
export const IAS = [
  { nome: 'ChatGPT', url: 'https://chatgpt.com/?q=' },
  { nome: 'Claude', url: 'https://claude.ai/new?q=' },
  { nome: 'Perplexity', url: 'https://www.perplexity.ai/search?q=' },
  { nome: 'Grok', url: 'https://grok.com/?q=' },
  { nome: 'Copilot', url: 'https://copilot.microsoft.com/?q=' },
];

export function truncar(texto, maximo) {
  if (!texto || texto.length <= maximo) return texto || '';
  return texto.slice(0, maximo - 1) + '…';
}

/** "há 3 dias" pra exibir; a data completa vai no title (tooltip). */
export function dataRelativa(iso) {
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

export function plural(n, palavra) {
  return n + ' ' + palavra + (n === 1 ? '' : 's');
}

export function contarPor(lista, chave) {
  const mapa = new Map();
  for (const item of lista) {
    const k = chave(item);
    mapa.set(k, (mapa.get(k) || 0) + 1);
  }
  return mapa;
}

export function maiorValor(mapa) {
  let melhor = null;
  for (const [chave, valor] of mapa) {
    if (!melhor || valor > melhor.valor) melhor = { chave, valor };
  }
  return melhor;
}

/* O que cada sigla significa — MESMOS textos do box "O que significam
   PLO, PLC, PDL…?" no fim do detalhe (fonte única; tooltips derivam daqui). */
export const SIGLAS_DESCRICAO = {
  'PLO': 'Projeto de Lei Ordinária — lei comum do município, aprovada por maioria simples.',
  'PLC': 'Projeto de Lei Complementar — regula temas que a Lei Orgânica manda tratar com mais rigor, exigindo quórum maior.',
  'PDL': 'Projeto de Decreto Legislativo — assuntos de competência exclusiva da Câmara, sem sanção do prefeito (ex.: títulos honoríficos).',
  'PRL': 'Projeto de Resolução Legislativa — assuntos internos da Câmara, como regimento e organização.',
  'PEMLO': 'Proposta de Emenda à Lei Orgânica — altera a "constituição" do município, com quórum qualificado.',
};

export function descricaoDaSigla(sigla) {
  return SIGLAS_DESCRICAO[sigla] || null;
}

/* média nacional de projetos por vereador/ano — cálculo próprio (hardcoded
   de propósito) a partir de amostra aleatória de 31 câmaras com SAPL do
   Interlegis: projetos de 2025 ÷ cadeiras da legislatura atual (média ≈ 5,
   mediana 1,3 — distribuição bimodal). Não trocar o ano sem manter a
   consistência ano ↔ legislatura do denominador. */
export const MEDIA_NACIONAL_ANUAL = 5;

/** Caminho de coluna com topo arredondado e base quadrada na linha do solo. */
export function caminhoColuna(x, base, altura, larguraBarra) {
  const y = base - altura;
  const r = Math.min(4, larguraBarra / 2, altura);
  return 'M' + x + ',' + base +
    ' V' + (y + r) +
    ' Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
    ' H' + (x + larguraBarra - r) +
    ' Q' + (x + larguraBarra) + ',' + y + ' ' + (x + larguraBarra) + ',' + (y + r) +
    ' V' + base + ' Z';
}

/** Prompt em pt-BR para as IAs, truncado pra caber na URL.
    contexto: {cidade, autor} — a cidade é a DO VEREADOR do projeto (nunca
    a do visitante); sem cidade nenhuma, fica genérico em vez de errar. */
export function montarPromptIA(p, contexto) {
  const cidade = contexto.cidade || null;
  const autor = contexto.autor || 'o vereador';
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
