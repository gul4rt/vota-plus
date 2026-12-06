import { useState } from 'react';
import {
  MEDIA_NACIONAL_ANUAL, caminhoColuna, contarPor, descricaoDaSigla,
  maiorValor, plural,
} from '../util.js';
import { useTooltipGrafico } from './Tooltip.jsx';

/* Gráficos SVG puros (decisão 1 — sem biblioteca), portados do app.js.
   Todo valor também é visível sem hover (rótulo na marca + visão em
   tabela); o tooltip só complementa. Cores via tokens validados nos
   2 temas (--grafico-cor / --grafico-suave, no style.css). */

export function TabelaDados({ cabecalhos, linhas }) {
  return (
    <table>
      <thead>
        <tr>
          {cabecalhos.map((h) => <th key={h} scope="col">{h}</th>)}
        </tr>
      </thead>
      <tbody>
        {linhas.map((valores, i) => (
          <tr key={i}>
            {valores.map((valor, j) => <td key={j}>{valor}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Colunas por ano; com comMedia, barra cinza da média nacional ao lado. */
export function GraficoAnos({ porAno, comMedia }) {
  const { mostrar, esconder } = useTooltipGrafico();
  const [ativo, definirAtivo] = useState(null); // índice do grupo em destaque

  const anos = [...porAno.keys()].sort((a, b) => a - b);
  const valores = anos.map((a) => porAno.get(a));
  const maximo = Math.max(...valores, comMedia ? MEDIA_NACIONAL_ANUAL : 1, 1);
  const banda = 56;
  const topo = 22;
  const alturaPlot = 120;
  const base = topo + alturaPlot;
  const larguraBarra = Math.min(24, Math.round(banda * 0.6));
  const larguraGrupo = comMedia ? larguraBarra * 2 + 2 : larguraBarra;
  const largura = Math.max(280, anos.length * banda);
  const alturaTotal = base + 26;

  function ligarEventos(grupo, rotuloCurto, e) {
    const caixa = e.currentTarget.getBoundingClientRect();
    mostrar(rotuloCurto[0], rotuloCurto[1],
      e.clientX ?? caixa.left + caixa.width / 2,
      e.clientY ?? caixa.top + caixa.height / 3);
    definirAtivo(grupo);
  }

  function soltar(grupo) {
    esconder();
    definirAtivo(null);
  }

  return (
    <>
      {comMedia && (
        <div className="legenda-grafico">
          <span className="item-legenda"><span className="amostra" style={{ background: 'var(--grafico-cor)' }} />Este vereador</span>
          <span className="item-legenda"><span className="amostra" style={{ background: 'var(--grafico-suave)' }} />Média nacional</span>
        </div>
      )}
      <svg viewBox={`0 0 ${largura} ${alturaTotal}`} role="img" className="svg-grafico">
        <line x1="2" x2={largura - 2} y1={base} y2={base} className="linha-base-grafico" />
        {anos.map((ano, i) => {
          const valor = porAno.get(ano);
          const inicioGrupo = banda * i + Math.round((banda - larguraGrupo) / 2);
          const alturaVereador = Math.max(2, Math.round((valor / maximo) * alturaPlot));
          const alturaMedia = comMedia
            ? Math.max(2, Math.round((MEDIA_NACIONAL_ANUAL / maximo) * alturaPlot))
            : null;
          const xMedia = inicioGrupo + larguraBarra + 2;
          const grupo = 'g' + i;
          return (
            <g key={ano} className={'coluna-grafico' + (ativo === grupo ? ' ativo' : '')}>
              <path d={caminhoColuna(inicioGrupo, base, alturaVereador, larguraBarra)} />
              <text x={inicioGrupo + larguraBarra / 2} y={base - alturaVereador - 6} textAnchor="middle">
                {valor}
              </text>
              <rect
                x={inicioGrupo} y="0" width={larguraBarra} height={alturaTotal}
                fill="transparent" tabIndex="0" role="img"
                aria-label={plural(valor, 'projeto') + ' em ' + ano}
                onPointerMove={(e) => ligarEventos(grupo, [String(valor), 'projetos em ' + ano], e)}
                onPointerLeave={() => soltar(grupo)}
                onFocus={(e) => ligarEventos(grupo, [String(valor), 'projetos em ' + ano], e)}
                onBlur={() => soltar(grupo)}
              />
              {comMedia && (
                <>
                  <path className="barra-media" d={caminhoColuna(xMedia, base, alturaMedia, larguraBarra)} />
                  <text x={xMedia + larguraBarra / 2} y={base - alturaMedia - 6} textAnchor="middle">
                    {MEDIA_NACIONAL_ANUAL}
                  </text>
                  <rect
                    x={xMedia} y="0" width={larguraBarra} height={alturaTotal}
                    fill="transparent" tabIndex="0" role="img"
                    aria-label={'Média nacional: ' + MEDIA_NACIONAL_ANUAL + ' projetos por ano'}
                    onPointerMove={(e) => ligarEventos(grupo,
                      [String(MEDIA_NACIONAL_ANUAL), 'projetos/ano · média nacional'], e)}
                    onPointerLeave={() => soltar(grupo)}
                    onFocus={(e) => ligarEventos(grupo,
                      [String(MEDIA_NACIONAL_ANUAL), 'projetos/ano · média nacional'], e)}
                    onBlur={() => soltar(grupo)}
                  />
                </>
              )}
              <text x={banda * i + banda / 2} y={base + 18} textAnchor="middle">{ano}</text>
            </g>
          );
        })}
      </svg>
    </>
  );
}

/** Barras horizontais rotuladas — usada pelo Panorama do detalhe (por tipo)
    e pelo painel da cidade (por tipo e por vereador). Dados: Map.
    SÓ as linhas de barra: a tabela fica por conta da página, dentro do
    <details class="tabela-grafico"> (tabela solta aqui dentro quebra o grid). */
export function BarrasHorizontais({ dados, rotuloContexto, contextoTooltip }) {
  const { mostrar, esconder } = useTooltipGrafico();
  const [ativo, definirAtivo] = useState(null);

  const pares = [...dados.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const maximo = Math.max(...pares.map((t) => t[1]), 1);

  function ligar(chave, texto, e) {
    mostrar(texto[0], texto[1], e.clientX, e.clientY);
    definirAtivo(chave);
  }

  function soltar() {
    esconder();
    definirAtivo(null);
  }

  function anclarComFoco(chave, texto, e) {
    const caixa = e.currentTarget.getBoundingClientRect();
    mostrar(texto[0], texto[1], caixa.left + caixa.width / 2, caixa.top + caixa.height / 2);
    definirAtivo(chave);
  }

  return (
    <>
      {pares.map(([chave, valor]) => {
        const texto = [String(valor), contextoTooltip + ' · ' + chave];
        return (
          <div
            key={chave}
            className={'linha-barra-grafico' + (ativo === chave ? ' ativo' : '')}
            tabIndex="0"
            role="img"
            aria-label={plural(valor, 'projeto') + ' ' + rotuloContexto + chave}
            onPointerMove={(e) => ligar(chave, texto, e)}
            onPointerLeave={soltar}
            onFocus={anclarComFoco.bind(null, chave, texto)}
            onBlur={soltar}
          >
            <span className="rotulo-barra-grafico" title={descricaoDaSigla(chave) || chave}>
              {chave}
            </span>
            <span className="trilho-barra-grafico">
              <span
                className="barra-grafico"
                style={{ width: Math.max(2, Math.round((valor / maximo) * 100)) + '%' }}
              />
            </span>
            <span className="valor-barra-grafico">{valor}</span>
          </div>
        );
      })}
    </>
  );
}

/* pequenos ajudantes usados pelas páginas */
export { contarPor, maiorValor };
