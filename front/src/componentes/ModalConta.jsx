import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useSessao } from './Sessao.jsx';
import { useToast } from './Toast.jsx';

/* Modal de conta — ÚNICO componente para as 4 páginas (substitui o modal
   duplicado do HTML legado). Modos de abertura: 'entrar' (padrão, anônimo),
   'cidade' e 'senha' (logado, via menu da conta). Telas internas:
   entrar / registrar / recuperar / código de recuperação.
   Os ids e classes replicam o markup legado para o style.css valer igual. */

const ContextoModal = createContext({ abrirModal: () => {} });

export function useModalConta() {
  return useContext(ContextoModal);
}

export function ModalContaProvider({ children }) {
  const { nome, definirSessao } = useSessao();
  const mostrarToast = useToast();
  const [aberto, definirAberto] = useState(false);
  const [modo, definirModo] = useState('entrar'); // 'entrar' | 'cidade' | 'senha'
  const [tela, definirTela] = useState('entrar'); // 'entrar' | 'registrar' | 'recuperar' | 'codigo'
  const [codigo, definirCodigo] = useState('');
  const [status, definirStatus] = useState({ texto: '', erro: false });
  const [casas, definirCasas] = useState([]);
  const logado = !!nome;

  const campoEntrar = useRef(null);
  const campoRecuperar = useRef(null);
  const campoCidade = useRef(null);
  const campoSenha = useRef(null);

  const abrirModal = useCallback((modoPedido = 'entrar') => {
    definirModo(modoPedido);
    definirTela('entrar');
    definirStatus({ texto: '', erro: false });
    definirAberto(true);
  }, []);

  const fecharModal = useCallback(() => definirAberto(false), []);

  // menu de cidades: só casas com SAPL confirmado no ar (uma carga por sessão)
  useEffect(() => {
    api.casas().then(definirCasas).catch(() => {
      /* menu é opcional; falha não bloqueia o cadastro */
    });
  }, []);

  // Esc fecha; foco vai ao primeiro campo da tela aberta
  useEffect(() => {
    if (!aberto) return;
    const aoTeclar = (e) => { if (e.key === 'Escape') fecharModal(); };
    document.addEventListener('keydown', aoTeclar);
    const alvo = tela === 'recuperar' ? campoRecuperar.current
      : modo === 'cidade' ? campoCidade.current
        : modo === 'senha' ? campoSenha.current
          : campoEntrar.current;
    alvo?.focus();
    return () => document.removeEventListener('keydown', aoTeclar);
  }, [aberto, modo, tela, fecharModal]);

  async function submeterConta(url, corpo, mensagemOk) {
    definirStatus({ texto: 'Enviando...', erro: false });
    try {
      const dados = url === '/api/login' ? await api.login(corpo.nome, corpo.senha)
        : await api.registrar(corpo.nome, corpo.senha, corpo.casaId);
      if (dados.codigoRecuperacao) {
        // cadastro: sessão ativa, mas o modal fica aberto mostrando o código —
        // é a única vez (fechar = "guardei")
        definirSessao(dados.nome, dados.casa);
        definirCodigo(dados.codigoRecuperacao);
        definirTela('codigo');
      } else {
        fecharModal();
        definirSessao(dados.nome, dados.casa);
      }
      mostrarToast(mensagemOk(dados));
    } catch (erro) {
      definirStatus({ texto: 'Erro: ' + erro.message, erro: true });
    }
  }

  async function aoEnviarEntrar(e) {
    e.preventDefault();
    const formulario = new FormData(e.target);
    await submeterConta('/api/login',
      { nome: formulario.get('nome').trim(), senha: formulario.get('senha') },
      (dados) => 'Bem-vindo(a), ' + dados.nome + '!');
  }

  async function aoEnviarRegistrar(e) {
    e.preventDefault();
    const formulario = new FormData(e.target);
    const casaId = parseInt(formulario.get('casaId'), 10);
    await submeterConta('/api/registrar',
      { nome: formulario.get('nome').trim(), senha: formulario.get('senha'), casaId },
      () => 'Conta criada!');
  }

  async function aoEnviarRecuperar(e) {
    e.preventDefault();
    const formulario = new FormData(e.target);
    definirStatus({ texto: 'Enviando...', erro: false });
    try {
      const dados = await api.recuperar(
        formulario.get('nome').trim(),
        formulario.get('codigo').trim(),
        formulario.get('novaSenha'));
      if (dados.codigoRecuperacao) {
        // o reset consome o código antigo e nasce um novo — mostrado UMA vez
        definirCodigo(dados.codigoRecuperacao);
        definirTela('codigo');
        mostrarToast('Senha redefinida! Guarde o novo código.');
      } else {
        definirTela('entrar');
        definirStatus({ texto: 'Senha redefinida! Entre com a nova senha.', erro: false });
      }
    } catch (erro) {
      definirStatus({ texto: 'Erro: ' + erro.message, erro: true });
    }
  }

  async function aoTrocarCidade(e) {
    e.preventDefault();
    const casaId = parseInt(new FormData(e.target).get('casaId'), 10);
    if (!casaId) {
      definirStatus({ texto: 'Escolha a nova cidade.', erro: true });
      return;
    }
    definirStatus({ texto: 'Salvando...', erro: false });
    try {
      const dados = await api.trocarCidade(casaId);
      fecharModal();
      definirSessao(dados.nome, dados.casa);
      mostrarToast('Cidade atualizada! A timeline muda com você.');
    } catch (erro) {
      definirStatus({ texto: 'Erro: ' + erro.message, erro: true });
    }
  }

  async function aoTrocarSenha(e) {
    e.preventDefault();
    const formulario = new FormData(e.target);
    definirStatus({ texto: 'Salvando...', erro: false });
    try {
      await api.trocarSenha(formulario.get('senhaAtual'), formulario.get('novaSenha'));
      fecharModal();
      mostrarToast('Senha atualizada!');
    } catch (erro) {
      definirStatus({ texto: 'Erro: ' + erro.message, erro: true });
    }
  }

  async function copiarCodigo() {
    try {
      await navigator.clipboard.writeText(codigo);
      mostrarToast('Código copiado.');
    } catch {
      mostrarToast(codigo);
    }
  }

  function aoFecharCodigo() {
    fecharModal();
    mostrarToast('Guarde o código — ele não será mostrado de novo.');
  }

  return (
    <ContextoModal.Provider value={{ abrirModal }}>
      {children}
      {aberto && (
        <div className="fundo-modal" onClick={(e) => { if (e.target === e.currentTarget) fecharModal(); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-titulo">
            <button className="fechar-modal" aria-label="Fechar" onClick={fecharModal}>&times;</button>
            <h2 id="modal-titulo">Sua conta</h2>
            <p className={'status' + (status.erro ? ' erro' : '')}>{status.texto}</p>

            {tela === 'entrar' && !logado && (
              <form className="form-conta" onSubmit={aoEnviarEntrar}>
                <h3>Entrar</h3>
                <input type="text" name="nome" placeholder="Nome de usuário" autoComplete="username" ref={campoEntrar} />
                <input type="password" name="senha" placeholder="Senha" autoComplete="current-password" />
                <button type="button" className="link-modal" onClick={() => {
                  definirTela('recuperar');
                  definirStatus({ texto: '', erro: false });
                }}>Esqueci minha senha</button>
                <button type="submit" className="botao botao-primario">Entrar</button>
              </form>
            )}

            {tela === 'recuperar' && (
              <form className="form-conta" onSubmit={aoEnviarRecuperar}>
                <h3>Redefinir senha</h3>
                <input type="text" name="nome" placeholder="Nome de usuário" autoComplete="username" ref={campoRecuperar} />
                <input type="text" name="codigo" placeholder="Código de recuperação (5 grupos de 5)" autoComplete="off" />
                <input type="password" name="novaSenha" placeholder="Nova senha (mínimo 6 caracteres)" autoComplete="new-password" />
                <button type="submit" className="botao botao-primario">Redefinir senha</button>
                <button type="button" className="link-modal" onClick={() => {
                  definirTela('entrar');
                  definirStatus({ texto: '', erro: false });
                }}>Voltar para o login</button>
              </form>
            )}

            {tela === 'codigo' && (
              <div className="form-conta">
                <h3>Seu código de recuperação</h3>
                <p className="texto-suave">Sem e-mail no Vota+, este código é a única forma de
                  recuperar a senha. Guarde-o em lugar seguro — ele não será mostrado
                  de novo.</p>
                <code className="codigo-recuperacao">{codigo}</code>
                <button type="button" className="botao botao-secundario" onClick={copiarCodigo}>Copiar código</button>
                <button type="button" className="botao botao-primario" onClick={aoFecharCodigo}>Guardei — fechar</button>
              </div>
            )}

            {tela === 'entrar' && !logado && (
              <form className="form-conta" onSubmit={aoEnviarRegistrar}>
                <h3>Criar conta</h3>
                <input type="text" name="nome" placeholder="Nome de usuário (3–40 caracteres)" autoComplete="username" />
                <input type="password" name="senha" placeholder="Senha (mínimo 6 caracteres)" autoComplete="new-password" />
                <label htmlFor="registrar-casa" className="rotulo-campo">Sua cidade (câmaras com SAPL no ar)</label>
                <select id="registrar-casa" name="casaId" required defaultValue="">
                  <option value="" disabled>Escolha sua cidade…</option>
                  {casas.map((casa) => (
                    <option key={casa.id} value={casa.id}>{casa.nome} ({casa.uf})</option>
                  ))}
                </select>
                <button type="submit" className="botao botao-secundario">Criar conta</button>
              </form>
            )}

            {tela === 'entrar' && logado && modo === 'cidade' && (
              <form className="form-conta" onSubmit={aoTrocarCidade}>
                <h3>Trocar cidade</h3>
                <p className="texto-suave">A timeline muda com você: ao alterar a sua cidade, a busca
                  e o feed passam a usar o SAPL da casa legislativa nova.</p>
                <p className="aviso-troca-cidade">⚠️ Você deixará de seguir os vereadores da cidade
                  anterior — a timeline começa do zero com a cidade nova.</p>
                <label htmlFor="trocar-casa" className="rotulo-campo">Nova cidade (câmaras com SAPL no ar)</label>
                <select id="trocar-casa" name="casaId" required defaultValue="" ref={campoCidade}>
                  <option value="" disabled>Escolha a nova cidade…</option>
                  {casas.map((casa) => (
                    <option key={casa.id} value={casa.id}>{casa.nome} ({casa.uf})</option>
                  ))}
                </select>
                <button type="submit" className="botao botao-primario">Salvar cidade</button>
              </form>
            )}

            {tela === 'entrar' && logado && modo === 'senha' && (
              <form className="form-conta" onSubmit={aoTrocarSenha}>
                <h3>Trocar senha</h3>
                <input type="password" name="senhaAtual" placeholder="Senha atual" autoComplete="current-password" ref={campoSenha} />
                <input type="password" name="novaSenha" placeholder="Nova senha (mínimo 6 caracteres)" autoComplete="new-password" />
                <button type="submit" className="botao botao-primario">Salvar senha</button>
              </form>
            )}
          </div>
        </div>
      )}
    </ContextoModal.Provider>
  );
}
