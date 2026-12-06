import { useEffect, useRef, useState } from 'react';
import { IAS, dataRelativa, descricaoDaSigla, montarPromptIA, truncar } from '../util.js';
import { useSessao } from './Sessao.jsx';
import { useToast } from './Toast.jsx';

/* Cartões compartilhados de projeto: CartaoEvento (linha do tempo do
   detalhe) e CartaoPost (feed da timeline). Ambos com selo de status,
   "Copiar link" (com a casa de origem) e menu "Perguntar à IA". */

function AcoesProjeto({ p, comIa, contextoIa }) {
  const { casa } = useSessao();
  const mostrarToast = useToast();
  const [menuAberto, definirMenuAberto] = useState(false);
  const caixaMenu = useRef(null);

  // clique fora fecha o menu de IAs (equivalente ao comportamento do legado,
  // que fechava todos os menus ao abrir um)
  useEffect(() => {
    if (!menuAberto) return;
    const aoClicar = (e) => {
      if (!e.target.closest('.menu-ia')) definirMenuAberto(false);
    };
    document.addEventListener('click', aoClicar);
    return () => document.removeEventListener('click', aoClicar);
  }, [menuAberto]);

  async function copiarLink() {
    // link interno com a casa de origem: quem é de outra cidade recebe
    // "projeto de outra cidade" em vez de abrir vereador errado (ids do
    // SAPL colidem entre instalações)
    const casaNoLink = casa ? '&casa=' + casa.id : '';
    const link = location.origin + '/consulta.html?projeto=' + p.idSapl + casaNoLink;
    try {
      await navigator.clipboard.writeText(link);
      mostrarToast('Link copiado: ' + truncar(link, 40));
    } catch {
      mostrarToast(link);
    }
  }

  return (
    <div className="evento-acoes">
      <span className={'selo-status ' + (p.emTramitacao ? 'selo-tramitando' : 'selo-finalizado')}>
        {p.emTramitacao ? 'Em tramitação' : 'Finalizado'}
      </span>
      {comIa && (
        <>
          <span className="empurrar" />
          <button
            className="botao-mini"
            title="Copia o link do projeto no Vota+ (abre o detalhe do vereador no projeto)"
            onClick={copiarLink}
          >
            Copiar link
          </button>
          <div className="menu-ia" ref={caixaMenu}>
            <button
              className="botao-mini botao-mini-principal"
              onClick={(e) => { e.stopPropagation(); definirMenuAberto(!menuAberto); }}
            >
              Perguntar à IA
            </button>
            {!menuAberto ? null : (
              <div className="menu-ia-lista">
                {IAS.map((ia) => (
                  <a key={ia.nome} href={ia.url + encodeURIComponent(montarPromptIA(p, contextoIa))}
                    target="_blank" rel="noopener noreferrer">
                    {ia.nome}
                  </a>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function CartaoEvento({ p, comIa, contextoIa, destacado }) {
  const quando = dataRelativa(p.data);
  return (
    <article className={'evento' + (destacado ? ' evento-destaque' : '')} data-id-sapl={p.idSapl}>
      <div className="evento-meta">{quando.curto} · {p.tipo}</div>
      <h3 className="evento-titulo">{p.tipo} nº {p.numero}/{p.ano}</h3>
      <p className="evento-ementa" title={quando.completa}>
        {p.ementa || 'Sem ementa cadastrada.'}
      </p>
      <AcoesProjeto p={p} comIa={comIa} contextoIa={contextoIa} />
    </article>
  );
}

/** Cartão-post do feed (timeline): autor + evento com IA/copiar. */
export function CartaoPost({ p, contextoIa }) {
  const quando = dataRelativa(p.data);
  const descricao = descricaoDaSigla(p.tipo);
  return (
    <article className="cartao-post">
      <div className="post-cabecalho">
        <Avatar foto={p.autorFoto} nome={p.autor} />
        <div>
          <a className="post-autor" href={'consulta.html?id=' + (p.autorId || '')}>
            {p.autor || 'Vereador'}
          </a>
          <span className="post-quando" title={quando.completa}>{quando.curto}</span>
        </div>
      </div>
      <h3 className="post-titulo" title={descricao || undefined}>
        {p.tipo} nº {p.numero}/{p.ano}
      </h3>
      <p className="post-ementa">{p.ementa || 'Sem ementa cadastrada.'}</p>
      <AcoesProjeto p={p} comIa contextoIa={contextoIa} />
    </article>
  );
}

/** Foto pequena com placeholder (iniciais) quando não há imagem. */
export function Avatar({ foto, nome, classe }) {
  if (foto) {
    return <img className={'avatar ' + (classe || '')} alt="" src={foto} />;
  }
  return (
    <span className={'avatar-placeholder ' + (classe || '')}>
      {(nome || '?').trim().charAt(0).toUpperCase()}
    </span>
  );
}

/** Caixa de erro com "Tentar novamente" (consulta e timeline). */
export function CaixaErro({ mensagem, tentarNovamente }) {
  return (
    <div className="caixa-erro">
      <p>Erro: {mensagem}</p>
      <button className="botao-mini botao-mini-principal" onClick={tentarNovamente}>
        Tentar novamente
      </button>
    </div>
  );
}
