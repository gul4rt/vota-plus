import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useModalConta } from '../componentes/ModalConta.jsx';
import { useSessao } from '../componentes/Sessao.jsx';
import { useToast } from '../componentes/Toast.jsx';
import { Avatar, CaixaErro, CartaoEvento } from '../componentes/CartaoEvento.jsx';
import { BarrasHorizontais, GraficoAnos, TabelaDados } from '../componentes/graficos.jsx';
import { contarPor, maiorValor, plural } from '../util.js';

/* Consulta (consulta.html): busca ↔ detalhe do vereador, com Panorama da
   atuação (gráficos reativos aos filtros), seguir/deixar de seguir, link
   compartilhável (?projeto=&casa=) e deep-link ?id=. */

const MENSAGEM_SEM_PROJETOS =
  'Nenhum projeto dos tipos PLO, PLC, PDL, PRL ou PEMLO encontrado para este vereador.';

export default function PaginaConsulta() {
  const { nome: usuarioNome, casa: usuarioCasa, carregado } = useSessao();
  const { abrirModal } = useModalConta();
  const mostrarToast = useToast();

  const [tela, definirTela] = useState('busca'); // 'busca' | 'detalhe'
  const [busca, definirBusca] = useState({
    status: 'Digite o nome de um vereador e clique em Buscar.',
    carregando: false, resultados: null, texto: '',
  });
  const [detalhe, definirDetalhe] = useState(null); // {vereador, projetos, erro, carregando, nota}
  const [filtros, definirFiltros] = useState({ ano: '', tipo: '', tema: '' });
  const [comMedia, definirComMedia] = useState(false);
  const [seguidos, definirSeguidos] = useState(() => new Set());
  const [destacado, definirDestacado] = useState(null); // idSapl do deep-link
  const projetoDestacar = useRef(null);
  const listaProjetos = useRef(null);
  const anonimo = !usuarioNome;

  /* ===== Seguidos (reCOMEÇA quando a sessão muda) ===== */
  useEffect(() => {
    let vivo = true;
    definirSeguidos(new Set());
    if (!usuarioNome) return;
    api.seguidos().then((lista) => {
      if (vivo) definirSeguidos(new Set(lista.map((s) => s.id)));
    }).catch(() => {
      /* sem lista, o botão mostra "Seguir" e o POST corrige no servidor */
    });
    return () => { vivo = false; };
  }, [usuarioNome]);

  /* ===== Anônimo não vê detalhe: volta pra busca com a caixa de bloqueio ===== */
  useEffect(() => {
    if (anonimo && tela === 'detalhe') mostrarEstadoBusca();
  }, [anonimo]); // eslint-disable-line react-hooks/exhaustive-deps

  function mostrarEstadoBusca() {
    definirTela('busca');
    definirDetalhe(null);
    history.replaceState(null, '', 'consulta.html');
  }

  /* ===== Deep-links de entrada (?id= e ?projeto=&casa=) ===== */
  useEffect(() => {
    if (!carregado) return; // espera a sessão: anônimo cai no bloqueio
    const params = new URLSearchParams(location.search);
    const projetoDaUrl = params.get('projeto');
    if (projetoDaUrl && /^\d+$/.test(projetoDaUrl)) {
      const casaDaUrl = params.get('casa');
      const casaValida = casaDaUrl && /^\d+$/.test(casaDaUrl) ? casaDaUrl : '';
      api.projetoCompartilhado(parseInt(projetoDaUrl, 10), casaValida)
        .then((dados) => {
          projetoDestacar.current = parseInt(projetoDaUrl, 10);
          abrirDetalhe(dados.autorId);
        })
        .catch((erro) => mostrarToast(erro.message));
      return;
    }
    const idDaUrl = params.get('id');
    if (idDaUrl && /^\d+$/.test(idDaUrl)) abrirDetalhe(parseInt(idDaUrl, 10));
  }, [carregado]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ===== Busca ===== */
  async function buscarVereadores(nomePesquisado) {
    const nome = nomePesquisado.trim();
    if (!nome) {
      definirBusca((b) => ({ ...b, status: 'Digite o nome de um vereador.', resultados: null }));
      return;
    }
    definirBusca((b) => ({ ...b, status: 'Buscando vereadores...', carregando: true, resultados: null, texto: nome }));
    try {
      const dados = await api.vereadores(nome);
      if (dados.length === 0) {
        definirBusca((b) => ({
          ...b, carregando: false, resultados: [],
          status: 'Nenhum vereador encontrado com "' + nome + '". Tente apenas parte do nome.',
        }));
        return;
      }
      definirBusca((b) => ({
        ...b, carregando: false, resultados: dados,
        status: dados.length === 1 ? 'Vereador encontrado:'
          : 'Encontrados ' + dados.length + ' vereadores. Clique em um:',
      }));
    } catch (erro) {
      definirBusca((b) => ({ ...b, carregando: false, status: '', resultados: null, erro: erro.message }));
    }
  }

  /* ===== Detalhe ===== */
  const abrirDetalhe = useCallback(async function (id, nomeConhecido) {
    definirBusca((b) => ({ ...b, resultados: null }));
    definirTela('detalhe');
    definirDetalhe({ carregando: true, vereador: null, projetos: [], erro: null, nomeConhecido });
    definirFiltros({ ano: '', tipo: '', tema: '' });
    history.replaceState(null, '', 'consulta.html?id=' + id);
    try {
      const [detalhes, projetos] = await Promise.all([
        api.vereador(id), api.projetos(id),
      ]);
      const agora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      definirDetalhe({
        carregando: false, vereador: detalhes,
        projetos: projetos.projetos || [], erro: null,
        nota: 'Última atualização: dados carregados às ' + agora + ' · Fonte: SAPL.',
      });
    } catch (erro) {
      definirDetalhe((d) => ({ ...d, carregando: false, erro: erro.message }));
    }
  }, []);

  /* ===== Filtros e recortes (o Panorama segue o mesmo recorte do feed) ===== */
  const projetos = detalhe?.projetos ?? [];
  const filtrados = projetos.filter((p) =>
    (!filtros.ano || String(p.ano) === filtros.ano) &&
    (!filtros.tipo || p.tipo === filtros.tipo) &&
    (!filtros.tema || (p.ementa || '').toLowerCase().includes(filtros.tema)));

  const anos = [...new Set(projetos.map((p) => p.ano))].sort((a, b) => b - a);
  const tipos = [...new Set(projetos.map((p) => p.tipo))].sort();

  // destaque do deep-link ?projeto=: rola até o cartão quando ele aparece
  useEffect(() => {
    if (!projetoDestacar.current || !listaProjetos.current) return;
    const alvo = listaProjetos.current.querySelector(
      '[data-id-sapl="' + projetoDestacar.current + '"]');
    if (!alvo) return; // projeto fora do recorte dos filtros — nada a fazer
    projetoDestacar.current = null;
    definirDestacado(parseInt(alvo.dataset.idSapl, 10));
    alvo.scrollIntoView({ block: 'center' });
  }, [filtrados, tela]);

  /* ===== Seguir / deixar de seguir ===== */
  async function alternarSeguir(id) {
    if (anonimo) {
      abrirModal();
      return;
    }
    const seguindo = seguidos.has(id);
    try {
      if (seguindo) {
        await api.deixarDeSeguir(id);
        definirSeguidos((s) => { const n = new Set(s); n.delete(id); return n; });
        mostrarToast('Você deixou de seguir este vereador.');
      } else {
        await api.seguir(id);
        definirSeguidos((s) => new Set(s).add(id));
        mostrarToast('Seguindo! Os projetos aparecem na Timeline em instantes.');
      }
    } catch (erro) {
      mostrarToast('Erro: ' + erro.message);
    }
  }

  /* ===== Panorama (dados derivados) ===== */
  const porAno = contarPor(filtrados, (p) => String(p.ano));
  const porTipo = contarPor(filtrados, (p) => p.tipo);
  const topoAno = maiorValor(porAno);
  const topoTipo = maiorValor(porTipo);
  const casaVereador = detalhe?.vereador?.casa?.nome || null;
  const contextoIa = {
    cidade: casaVereador || usuarioCasa?.nome || null,
    autor: detalhe?.vereador?.nome || null,
  };

  const v = detalhe?.vereador;
  const metaPartes = v ? [
    ...(v.partido ? [v.partido] : []),
    'Vereador(a)',
    ...(v.casa?.nome ? ['Câmara Municipal de ' + v.casa.nome] : []),
    ...(v.mandato ? ['Mandato ' + v.mandato] : []),
  ] : [];

  return (
    <main className="container">
      {tela === 'busca' && (
        <section className="secao">
          <h1>Vereadores</h1>

          {!anonimo && (
            <form className="form-busca" onSubmit={(e) => {
              e.preventDefault();
              buscarVereadores(new FormData(e.target).get('nome') || '');
            }}>
              <input type="text" name="nome" placeholder="Digite o nome do vereador… Ex.: Angelo, Alda, Adalberto" autoComplete="off" />
              <button type="submit" className="botao botao-primario" disabled={busca.carregando}>Buscar</button>
            </form>
          )}

          {anonimo && (
            <div className="caixa-vazio caixa-bloqueio">
              <p>Entre na sua conta para consultar os vereadores da sua cidade.</p>
              <div className="acoes-bloqueio">
                <button className="botao botao-primario" onClick={() => abrirModal()}>Entrar</button>
                <button className="botao botao-secundario" onClick={() => abrirModal()}>Criar conta</button>
              </div>
            </div>
          )}

          <p className="status">{busca.status}</p>
          {busca.carregando && <div className="carregando"><span className="spinner" /></div>}
          {busca.erro && <CaixaErro mensagem={busca.erro} tentarNovamente={() => buscarVereadores(busca.texto)} />}

          <div className="lista-vereadores">
            {(busca.resultados || []).map((ver) => (
              <button key={ver.id} className="item-vereador" onClick={() => abrirDetalhe(ver.id, ver.nome)}>
                {ver.foto && <img className="mini-foto" alt="" src={ver.foto} />}
                <span>{ver.nome}</span>
                {!ver.ativo && <span className="selo-inativo">inativo</span>}
              </button>
            ))}
          </div>

          <div className="cartao cartao-funcoes">
            <h2>O que faz um vereador?</h2>
            <p className="texto-suave">É o parlamentar do município — o elo entre os bairros e a
              prefeitura. Na prática, o trabalho tem três frentes:</p>
            <ul>
              <li><strong>Legislar:</strong> propõe e vota os projetos que viram as leis da cidade —
                do transporte ao uso do solo urbano.</li>
              <li><strong>Fiscalizar:</strong> acompanha as contas e as ações da prefeitura e pode
                abrir investigações.</li>
              <li><strong>Representar:</strong> leva ao plenário as demandas dos moradores que o
                elegeram.</li>
            </ul>
          </div>
        </section>
      )}

      {tela === 'detalhe' && (
        <section className="secao">
          <button className="botao-voltar" onClick={mostrarEstadoBusca}>← Escolher vereador</button>

          <div className="vereador-cabecalho">
            <Avatar foto={v?.foto} nome={v?.nome} />
            <div className="vereador-identidade">
              <h1>{v ? v.nome : (detalhe?.nomeConhecido || 'Carregando...')}</h1>
              <p className="linha-meta">{metaPartes.join(' · ')}</p>
            </div>
            <div className="vereador-acoes">
              {v && (
                <button
                  className={'botao ' + (seguidos.has(v.id) ? 'botao-seguindo' : 'botao-primario')}
                  onClick={() => alternarSeguir(v.id)}
                >
                  {seguidos.has(v.id) ? 'Seguindo' : 'Seguir'}
                </button>
              )}
              <div className="filtros">
                <div className="campo-seletor">
                  <label htmlFor="filtro-ano">Período</label>
                  <select id="filtro-ano" value={filtros.ano}
                    onChange={(e) => definirFiltros((f) => ({ ...f, ano: e.target.value }))}>
                    <option value="">Todos</option>
                    {anos.map((ano) => <option key={ano} value={ano}>{ano}</option>)}
                  </select>
                </div>
                <div className="campo-seletor">
                  <label htmlFor="filtro-tipo">Tipo de projeto</label>
                  <select id="filtro-tipo" value={filtros.tipo}
                    onChange={(e) => definirFiltros((f) => ({ ...f, tipo: e.target.value }))}>
                    <option value="">Todos</option>
                    {tipos.map((tipo) => <option key={tipo} value={tipo}>{tipo}</option>)}
                  </select>
                </div>
                <div className="campo-seletor">
                  <label htmlFor="filtro-tema-detalhe">Pesquisar projeto</label>
                  <input
                    type="text" id="filtro-tema-detalhe" placeholder="ex.: transporte, saúde…"
                    autoComplete="off" value={filtros.tema}
                    onChange={(e) => definirFiltros((f) => ({ ...f, tema: e.target.value }))}
                  />
                </div>
              </div>
            </div>
          </div>

          {v && (v.email || v.telefone) && (
            <dl className="vereador-info">
              {v.email && <div><dt>E-mail</dt><dd>{v.email}</dd></div>}
              {v.telefone && <div><dt>Telefone</dt><dd>{v.telefone}</dd></div>}
            </dl>
          )}
          {v?.biografia && (
            <details className="biografia-caixa">
              <summary>Biografia</summary>
              <p>{v.biografia}</p>
            </details>
          )}

          {filtrados.length > 0 && (
            <section className="painel-estatisticas">
              <h2>Panorama da atuação</h2>
              <div className="linha-estatisticas">
                <div className="cartao-estatistica">
                  <span className="rotulo-estatistica">Total de projetos</span>
                  <span className="valor-estatistica">{filtrados.length}</span>
                </div>
                {topoAno && (
                  <div className="cartao-estatistica">
                    <span className="rotulo-estatistica">Ano mais ativo</span>
                    <span className="valor-estatistica">{topoAno.chave}</span>
                    <span className="sub-estatistica">{plural(topoAno.valor, 'projeto')}</span>
                  </div>
                )}
                {topoTipo && (
                  <div className="cartao-estatistica">
                    <span className="rotulo-estatistica">Tipo mais comum</span>
                    <span className="valor-estatistica">{topoTipo.chave}</span>
                    <span className="sub-estatistica">{plural(topoTipo.valor, 'projeto')}</span>
                  </div>
                )}
              </div>
              <div className="grade grade-estatisticas">
                <figure className="cartao cartao-grafico">
                  <figcaption className="titulo-grafico">Projetos por ano</figcaption>
                  <label className="chk-media">
                    <input type="checkbox" checked={comMedia}
                      onChange={(e) => definirComMedia(e.target.checked)} />
                    Comparar com a média nacional
                  </label>
                  <div className="grafico">
                    <GraficoAnos porAno={porAno} comMedia={comMedia} />
                  </div>
                  {!comMedia ? null : (
                    <p className="fonte-media">
                      Média nacional: 5 projetos por vereador/ano — cálculo próprio a partir de
                      amostra aleatória de 31 câmaras com SAPL Interlegis (ano de 2025);
                      câmaras sem registro de produção contam como zero.
                    </p>
                  )}
                  <details className="tabela-grafico">
                    <summary>Ver como tabela</summary>
                    <TabelaDados
                      cabecalhos={comMedia ? ['Ano', 'Projetos', 'Média nacional'] : ['Ano', 'Projetos']}
                      linhas={[...porAno.keys()].sort((a, b) => a - b).map((a) => comMedia
                        ? [a, String(porAno.get(a)), '5']
                        : [a, String(porAno.get(a))])}
                    />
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
                        .map(([chave, valor]) => [chave, String(valor)])} />
                  </details>
                </figure>
              </div>
            </section>
          )}

          <h2>Timeline da atuação</h2>
          <p className="feed-ordem">Mais recentes primeiro</p>

          {detalhe?.carregando && (
            <div>
              <div className="linha-tempo">
                <div className="skeleton skeleton-evento" />
                <div className="skeleton skeleton-evento" />
                <div className="skeleton skeleton-evento" />
              </div>
            </div>
          )}

          {detalhe?.erro && <CaixaErro mensagem={detalhe.erro} tentarNovamente={() => abrirDetalhe(v?.id, detalhe.nomeConhecido)} />}

          <div className="linha-tempo" ref={listaProjetos}>
            {projetos.length === 0 && !detalhe?.carregando && (
              <p className="status">{MENSAGEM_SEM_PROJETOS}</p>
            )}
            {projetos.length > 0 && filtrados.length === 0 && (
              <div className="caixa-vazio">Nenhum projeto com esses filtros.</div>
            )}
            {filtrados.map((p) => (
              <CartaoEvento key={p.idSapl} p={p} comIa contextoIa={contextoIa}
                destacado={destacado === p.idSapl} />
            ))}
          </div>

          <p className="nota-fonte">{detalhe?.nota}</p>

          <details className="caixa-tipos">
            <summary>O que significam PLO, PLC, PDL…? (tipos de matéria)</summary>
            <p className="texto-suave">A consulta reúne projetos destes cinco tipos:</p>
            <div className="grade grade-3">
              <div className="cartao cartao-tipo">
                <span className="sigla">PLO</span>
                <h3>Projeto de Lei Ordinária</h3>
                <p>Lei comum do município, aprovada por maioria simples.</p>
              </div>
              <div className="cartao cartao-tipo">
                <span className="sigla">PLC</span>
                <h3>Projeto de Lei Complementar</h3>
                <p>Lei sobre temas que a Lei Orgânica manda regulamentar com mais rigor, exigindo quórum maior.</p>
              </div>
              <div className="cartao cartao-tipo">
                <span className="sigla">PDL</span>
                <h3>Projeto de Decreto Legislativo</h3>
                <p>Trata de assuntos de competência exclusiva da Câmara, sem sanção do prefeito (por exemplo, títulos honoríficos).</p>
              </div>
              <div className="cartao cartao-tipo">
                <span className="sigla">PRL</span>
                <h3>Projeto de Resolução Legislativa</h3>
                <p>Trata de assuntos internos da Câmara, como regimento e organização.</p>
              </div>
              <div className="cartao cartao-tipo">
                <span className="sigla">PEMLO</span>
                <h3>Proposta de Emenda à Lei Orgânica</h3>
                <p>Altera a Lei Orgânica do município, que funciona como a “constituição” local, com quórum qualificado.</p>
              </div>
            </div>
          </details>
        </section>
      )}
    </main>
  );
}
