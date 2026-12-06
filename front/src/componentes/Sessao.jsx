import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../api.js';

/* Sessão da conta: {nome, casa, carregado} compartilhado entre navbar,
   modal e páginas. Verifica /api/eu na montagem (como o app.js fazia). */

const ContextoSessao = createContext(null);

export function SessaoProvider({ children }) {
  const [sessao, definir] = useState({ nome: null, casa: null, carregado: false });

  useEffect(() => {
    let vivo = true;
    api.eu().then((dados) => {
      if (vivo) definir({ nome: dados?.nome ?? null, casa: dados?.casa ?? null, carregado: true });
    });
    return () => { vivo = false; };
  }, []);

  const definirSessao = useCallback((nome, casa) => {
    definir({ nome: nome ?? null, casa: casa ?? null, carregado: true });
  }, []);

  const sair = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      definirSessao(null, null);
    }
  }, [definirSessao]);

  return (
    <ContextoSessao.Provider value={{ ...sessao, definirSessao, sair }}>
      {children}
    </ContextoSessao.Provider>
  );
}

export function useSessao() {
  return useContext(ContextoSessao);
}
