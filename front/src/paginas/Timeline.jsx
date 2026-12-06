import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useSessao } from '../componentes/Sessao.jsx';
import { useToast } from '../componentes/Toast.jsx';
import { Avatar, CaixaErro, CartaoPost } from '../componentes/CartaoEvento.jsx';

/* Timeline (timeline.html): feed do espelho com pesquisa por tema e
   sidebar Seguindo (recolhível no mobile). Página de 20 com "Carregar
   mais" (temMais via busca de 21 no servidor). */

const PAGINA = 20; // referência; quem pagina de verdade é o servidor

export default function PaginaTimeline() {
  const { nome: usuarioNome, casa: usuarioCasa } = useSessao();
  const mostrarToast = useToast();

  const [feed, definirFeed] = useState({ projetos: [], temMais: false, carregando: false, erro: null });
  const [filtroAutor, definirFiltroAutor] = useState(null); // {id, nome}
  const [filtroTema, definirFiltroTema] = useState(null); // texto da ementa
  const [seguidos, definirSeguidos] = useState([]); // lista da sidebar
  const [caixaAberta, definirCaixaAberta] = useState(false); // toggle mobile
  const [confirmarId, definirConfirmarId] = useState(null); // confirmação inline do deseguir
  const [voltarTopoVisivel, definirVoltarTopo] = useState(false);
  const paginaRef = useRef(0);

  /* ===== (Re)carga da timeline e da sidebar quando a sessão muda ===== */
  useEffect(() => {
    paginaRef.current = 0;
    definirFiltroAutor(null);
    definirFiltroTema(null);
    if (!usuarioNome) {
      definirSeguidos([]);
      definirFeed({ projetos: [], temMais: false, carregando: false, erro: null });
      return;
    }
    api.seguidos().then(definirSeguidos).catch(() => definirSeguidos([]));
    carregar(false);
  }, [usuarioNome, usuarioCasa]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ===== "Voltar ao topo" depois de rolar ===== */
  useEffect(() => {
    const aoRolar = () => definirVoltarTopo(window.scrollY >= 600);
    window.addEventListener('scroll', aoRolar);
    return () => window.removeEventListener('scroll', aoRolar);
  }, []);

  /* ===== Confirmação inline: clicar fora cancela ===== */
  useEffect(() => {
    if (confirmarId == null) return;
    const cancelar = () => definirConfirmarId(null);
    document.addEventListener('click', cancelar);
    return () => document.removeEventListener('click', cancelar);
  }, [confirmarId]);

  const carregar = useCallback(async function (mais) {
    const pagina = paginaRef.current + 1;
    definirFeed((f) => ({ ...f, carregando: true }));
    if (!mais) {
      definirFeed((f) => ({ ...f, projetos: [], erro: null }));
    }
    try {
      const dados = await api.timeline(pagina, filtroAutor?.id, filtroTema);
      paginaRef.current = pagina;
      definirFeed((f) => ({
        projetos: mais ? [...f.projetos, ...dados.projetos] : dados.projetos,
        temMais: !!dados.temMais,
        carregando: false,
        erro: null,
      }));
    } catch (erro) {
      definirFeed((f) => ({ ...f, carregando: false, erro: erro.message }));
    }
  }, [filtroAutor, filtroTema]);

  function pesquisarTema(texto) {
    const recorte = texto.trim().length > 0 ? texto.trim() : null;
    definirFiltroTema(recorte);
    paginaRef.current = 0;
    carregarCom(recorte, filtroAutor);
  }

  /** carrega com recortes explícitos (os states ainda nem atualizaram) */
  function carregarCom(tema, autor) {
    const pagina = 1;
    definirFeed((f) => ({ ...f, carregando: true, projetos: [], erro: null }));
    api.timeline(pagina, autor?.id, tema).then((dados) => {
      paginaRef.current = pagina;
      definirFeed({ projetos: dados.projetos, temMais: !!dados.temMais, carregando: false, erro: null });
    }).catch((erro) => {
      definirFeed((f) => ({ ...f, carregando: false, erro: erro.message }));
    });
  }

  function verNoFeed(seguido) {
    const autor = { id: seguido.id, nome: seguido.nome || 'Vereador #' + seguido.id };
    definirFiltroAutor(autor);
    definirFiltroTema(null);
    paginaRef.current = 0;
    carregarCom(null, autor);
    if (window.innerWidth <= 900) definirCaixaAberta(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function deseguir(seguido) {
    definirConfirmarId(null);
    try {
      await api.deixarDeSeguir(seguido.id);
      const novaLista = seguidos.filter((x) => x.id !== seguido.id);
      definirSeguidos(novaLista);
      if (filtroAutor?.id === seguido.id) {
        definirFiltroAutor(null);
        paginaRef.current = 0;
        carregarCom(filtroTema, null);
      }
      mostrarToast('Você deixou de seguir ' + (seguido.nome || 'este vereador') + '.');
    } catch (erro) {
      mostrarToast('Erro: ' + erro.message);
    }
  }

  /* ===== Derivados (estados vazios e contexto do status) ===== */
  const logado = !!usuarioNome;
  let vazio = null;
  if (!logado) {
    vazio = <div className="caixa-vazio">Entre na sua conta para ver a timeline dos vereadores que você segue.</div>;
  } else if (feed.projetos.length === 0 && !feed.carregando && !feed.erro) {
    vazio = (filtroAutor || filtroTema)
      ? <div className="caixa-vazio">Nenhum projeto com esse recorte.</div>
      : <div className="caixa-vazio">Nada por aqui ainda. <a href="consulta.html">Encontre vereadores</a> para seguir e montar sua timeline.</div>;
  }

  // contador ("Exibindo N projeto(s)") era ruído; o único contexto que
  // ajuda é saber de quem é o feed quando está filtrado
  let contextoStatus = '';
  if (filtroAutor && filtroTema) {
    contextoStatus = 'Projetos de ' + filtroAutor.nome + ' com "' + filtroTema + '".';
  } else if (filtroAutor) {
    contextoStatus = 'Projetos de ' + filtroAutor.nome + '.';
  } else if (filtroTema) {
    contextoStatus = 'Projetos com "' + filtroTema + '" na ementa.';
  }

  const contextoIa = { cidade: usuarioCasa?.nome || null, autor: null };

  return (
    <>
      <main className="container">
        <section className="secao">
          <div className="feed-cabecalho">
            <h1>Timeline</h1>
            <span className="feed-ordem">Mais recentes primeiro</span>
          </div>

          {/* pesquisa por tema: textual na ementa do espelho (instantâneo);
              submeter vazio limpa o recorte */}
          <form className="form-tema" onSubmit={(e) => {
            e.preventDefault();
            pesquisarTema(new FormData(e.target).get('tema') || '');
          }}>
            <input type="text" name="tema" placeholder="Pesquisar por tema — ex.: transporte, saúde…" autoComplete="off" />
            <button type="submit" className="botao botao-secundario">Pesquisar</button>
          </form>

          <div className="layout-feed">
            <aside className={'seguindo' + (caixaAberta ? ' aberto' : '')} id="seguindo-caixa">
              <button
                className="botao botao-secundario seguindo-toggle"
                onClick={() => definirCaixaAberta(!caixaAberta)}
              >
                Seguindo <span aria-hidden="true">▾</span>
              </button>
              <h2 className="seguindo-titulo">Seguindo</h2>
              <div className="seguindo-lista">
                {!logado && (
                  <p className="seguindo-vazio">Entre na sua conta para gerenciar quem você segue.</p>
                )}
                {logado && seguidos.length === 0 && (
                  <>
                    <p className="seguindo-vazio">Você ainda não segue ninguém.</p>
                    <a href="consulta.html" className="botao botao-secundario">Encontrar vereadores</a>
                  </>
                )}
                {logado && seguidos.map((s) => (
                  <div key={s.id} className="seguindo-item">
                    <Avatar foto={s.foto} nome={s.nome} />
                    <div className="seguindo-dados">
                      <a className="seguindo-nome" href={'consulta.html?id=' + s.id}>
                        {s.nome || 'Vereador #' + s.id}
                      </a>
                      <div className="seguindo-partido">{s.partido || '—'}</div>
                    </div>
                    <div className="seguindo-acoes">
                      <button className="botao-mini" onClick={() => verNoFeed(s)}>Ver no feed</button>
                      <button
                        className={'botao-mini' + (confirmarId === s.id ? ' botao-mini-principal' : '')}
                        onClick={(e) => {
                          e.stopPropagation();
                          // confirmação inline: 1º clique prepara, 2º executa
                          if (confirmarId === s.id) deseguir(s);
                          else definirConfirmarId(s.id);
                        }}
                      >
                        {confirmarId === s.id ? 'Confirmar?' : 'Deixar de seguir'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </aside>

            <div>
              <p className="status">{contextoStatus}</p>
              {feed.carregando && (
                <div>
                  <div className="skeleton skeleton-evento" />
                  <div className="skeleton skeleton-evento" style={{ marginTop: 14 }} />
                  <div className="skeleton skeleton-evento" style={{ marginTop: 14 }} />
                </div>
              )}
              {feed.erro && (
                <CaixaErro mensagem={feed.erro} tentarNovamente={() => {
                  paginaRef.current = 0;
                  carregar(false);
                }} />
              )}
              <div id="feed">
                {feed.projetos.map((p) => (
                  <CartaoPost key={p.idSapl} p={p}
                    contextoIa={{ ...contextoIa, autor: p.autor }} />
                ))}
              </div>
              <div className="timeline-mais">
                {!feed.temMais ? null : (
                  <button
                    className="botao botao-secundario"
                    disabled={feed.carregando}
                    onClick={() => carregar(true)}
                  >
                    Carregar mais
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      <button
        className="voltar-topo"
        aria-label="Voltar ao topo"
        hidden={!voltarTopoVisivel}
        onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      >
        ↑
      </button>
    </>
  );
}
