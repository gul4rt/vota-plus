import { createContext, useCallback, useContext, useRef, useState } from 'react';

/* Aviso efêmero no rodapé (mesmo comportamento do #toast do app.js). */

const ContextoToast = createContext(() => {});

export function ToastProvider({ children }) {
  const [mensagem, definirMensagem] = useState(null);
  const timer = useRef(null);

  const mostrarToast = useCallback((texto) => {
    definirMensagem(texto);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => definirMensagem(null), 2600);
  }, []);

  return (
    <ContextoToast.Provider value={mostrarToast}>
      {children}
      <div id="toast" className={mensagem ? 'toast visivel' : 'toast'} role="status">
        {mensagem ?? ''}
      </div>
    </ContextoToast.Provider>
  );
}

export function useToast() {
  return useContext(ContextoToast);
}
