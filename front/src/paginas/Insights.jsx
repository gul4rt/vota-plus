import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useModalConta } from '../componentes/ModalConta.jsx';
import { useSessao } from '../componentes/Sessao.jsx';
import { BarrasHorizontais, TabelaDados } from '../componentes/graficos.jsx';
import { plural } from '../util.js';

/* Insights (insights.html): painel "Sua cidade" — agregação da casa inteira
   via /api/cidade. Estados: anônimo → bloqueio; sem cidade → aviso com CTA;
   com cidade → painel (erro aparece no status, no lugar). */

export default function PaginaInsights() {
  const { nome: usuarioNome, casa: usuarioCasa } = useSessao();
  const { abrirModal } = useModalConta();

  const [dados, definirDados] = useState(null);
  const [status, definirStatus] = useState({ texto: '', erro: false });
  const logado = !!usuarioNome;
  const temCidade = !!usuarioCasa;

  useEffect(() => {
    if (!logado || !temCidade) return;
    let vivo = true;
    definirDados(null);
    definirStatus({
      texto: 'Calculando o panorama da cidade… pode levar um minuto na primeira vez.',
      erro: false,
    });
    api.cidade().then((resposta) => {
      if (!vivo) return;
      if (resposta.totalProjetos === 0) {
        definirStatus({
          texto: 'A base do SAPL desta cidade não tem projetos dos tipos acompanhados pelo Vota+.',
          erro: false,
        });
        return;
      }
      definirStatus({ texto: '', erro: false });
      definirDados(resposta);
    }).catch(() => {
      // página dedicada: o erro aparece no lugar, sem esconder a seção
      if (vivo) definirStatus({
        texto: 'Não foi possível carregar o panorama agora. Tente recarregar a página.',
        erro: true,
      });
    });
    return () => { vivo = false; };
  }, [logado, temCidade, usuarioCasa?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const ranking = dados ? new Map(dados.ranking.map((r) => [r.nome, r.total])) : null;
  const porTipo = dados ? new Map(dados.porTipo.map((t) => [t.sigla, t.total])) : null;

  return (
    <main className="container">
      <section className="secao">
        {!logado && (
          <div className="caixa-bloqueio">
            <p>Entre na sua conta para ver o panorama da sua cidade.</p>
            <div className="acoes-bloqueio">
              <button className="botao botao-secundario" onClick={() => abrirModal()}>Entrar</button>
              <button className="botao botao-primario" onClick={() => abrirModal()}>Criar conta</button>
            </div>
          </div>
        )}

        {logado && !temCidade && (
          <div className="caixa-bloqueio">
            <p>Escolha a sua cidade no cadastro para ver o panorama.</p>
            <div className="acoes-bloqueio">
              <button className="botao botao-secundario" onClick={() => abrirModal('cidade')}>Escolher cidade</button>
            </div>
          </div>
        )}

        {logado && temCidade && (
          <div>
            <div className="feed-cabecalho">
              <h1>Panorama da cidade</h1>
              <span className="feed-ordem">{usuarioCasa.nome} · {usuarioCasa.uf}</span>
            </div>
            <p className={'status' + (status.erro ? ' erro' : '')}>{status.texto}</p>
            {dados && (
              <>
                <div className="linha-estatisticas">
                  <div className="cartao-estatistica">
                    <span className="rotulo-estatistica">Total de projetos</span>
                    <span className="valor-estatistica">{dados.totalProjetos}</span>
                    <span className="sub-estatistica">na cidade</span>
                  </div>
                  <div className="cartao-estatistica">
                    <span className="rotulo-estatistica">Vereadores com projetos</span>
                    <span className="valor-estatistica">{dados.parlamentaresComProjeto}</span>
                    <span className="sub-estatistica">na base do SAPL</span>
                  </div>
                  {dados.porTipo.length > 0 && (
                    <div className="cartao-estatistica">
                      <span className="rotulo-estatistica">Tipo mais comum</span>
                      <span className="valor-estatistica">{dados.porTipo[0].sigla}</span>
                      <span className="sub-estatistica">{plural(dados.porTipo[0].total, 'projeto')}</span>
                    </div>
                  )}
                </div>
                <div className="grade grade-estatisticas">
                  <figure className="cartao cartao-grafico">
                    <figcaption className="titulo-grafico">Produção por vereador</figcaption>
                    <div className="grafico">
                      <BarrasHorizontais dados={ranking} rotuloTabela="Vereador"
                        rotuloContexto="de " contextoTooltip="projetos" />
                    </div>
                    <details className="tabela-grafico">
                      <summary>Ver como tabela</summary>
                      <TabelaDados cabecalhos={['Vereador', 'Projetos']}
                        linhas={[...ranking.entries()]
                          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                          .map(([nome, total]) => [nome, String(total)])} />
                    </details>
                  </figure>
                  <figure className="cartao cartao-grafico">
                    <figcaption className="titulo-grafico">Projetos por tipo</figcaption>
                    <div className="grafico">
                      <BarrasHorizontais dados={porTipo} rotuloTabela="Tipo"
                        rotuloContexto="do tipo " contextoTooltip="projetos" />
                    </div>
                    <details className="tabela-grafico">
                      <summary>Ver como tabela</summary>
                      <TabelaDados cabecalhos={['Tipo', 'Projetos']}
                        linhas={[...porTipo.entries()].sort((a, b) => b[1] - a[1])
                          .map(([sigla, total]) => [sigla, String(total)])} />
                    </details>
                  </figure>
                </div>
                <p className="nota-fonte">Coautoria conta para cada autor: um projeto com dois
                  vereadores soma 1 no total e 1 para cada um no ranking. Os nomes vêm do
                  SAPL da cidade e são normalizados só para exibição.</p>
              </>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
