import { useEffect, useRef, useState } from 'react';
import { useSessao } from './Sessao.jsx';
import { useModalConta } from './ModalConta.jsx';
import { useToast } from './Toast.jsx';
import BotaoTema from './BotaoTema.jsx';

/* Navbar compartilhada. Anônimo não vê os links Timeline e Insights
   (mesma regra do app.js). "Sair" fica no card do menu no mobile
   (#item-sair some no desktop via CSS) e no botão de texto no desktop.
   Os ids replicam o markup legado para o style.css valer igual. */

const ICONE_USUARIO = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </svg>
);

export default function Navbar({ pagina }) {
  const { nome, casa, sair } = useSessao();
  const { abrirModal } = useModalConta();
  const mostrarToast = useToast();
  const [menuAberto, definirMenuAberto] = useState(false);
  const caixaMenu = useRef(null);
  const logado = !!nome;

  // clique fora fecha o card do menu (mesma regra do legado)
  useEffect(() => {
    if (!menuAberto) return;
    const aoClicar = (e) => {
      if (!e.target.closest('.menu-conta')) definirMenuAberto(false);
    };
    document.addEventListener('click', aoClicar);
    return () => document.removeEventListener('click', aoClicar);
  }, [menuAberto]);

  async function encerrarSessao() {
    definirMenuAberto(false);
    await sair();
    mostrarToast('Sessão encerrada.');
  }

  return (
    <nav className="navbar">
      <div className="container nav-conteudo">
        <a href="index.html" className="marca">Vota<span>+</span></a>
        <div className="nav-links">
          <a href="index.html" className={pagina === 'inicio' ? 'ativo' : undefined}>Início</a>
          <a href="consulta.html" className={pagina === 'consulta' ? 'ativo' : undefined}>Vereadores</a>
          {logado && <a href="insights.html" className={pagina === 'insights' ? 'ativo' : undefined}>Insights</a>}
          {logado && <a href="timeline.html" className={pagina === 'timeline' ? 'ativo' : undefined}>Timeline</a>}
        </div>
        <div className="nav-direita">
          <div className="nav-conta" id="nav-conta">
            <div className="menu-conta">
              {logado && (
                <>
                  <button
                    id="nav-usuario"
                    className="nav-usuario"
                    onClick={(e) => { e.stopPropagation(); definirMenuAberto(!menuAberto); }}
                  >
                    {ICONE_USUARIO}
                    <strong>{nome}</strong>
                  </button>
                  {menuAberto && (
                    <div className="menu-conta-lista" id="menu-conta-lista">
                      <div className="menu-conta-cabecalho">
                        <span className="menu-conta-nome">{nome}</span>
                        <span className="menu-conta-cidade">
                          {casa ? casa.nome + ' · ' + casa.uf : 'Sem cidade definida'}
                        </span>
                      </div>
                      <button type="button" onClick={() => { definirMenuAberto(false); abrirModal('cidade'); }}>
                        Trocar cidade
                      </button>
                      <button type="button" onClick={() => { definirMenuAberto(false); abrirModal('senha'); }}>
                        Trocar senha
                      </button>
                      <button type="button" id="item-sair" onClick={encerrarSessao}>Sair</button>
                    </div>
                  )}
                </>
              )}
            </div>
            {logado && (
              <button className="botao botao-secundario" id="botao-sair" onClick={encerrarSessao}>Sair</button>
            )}
            {!logado && (
              <button className="botao botao-primario" id="botao-entrar" onClick={() => abrirModal()}>Entrar</button>
            )}
            <BotaoTema />
          </div>
        </div>
      </div>
    </nav>
  );
}
