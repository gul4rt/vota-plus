import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

/* Tooltip único dos gráficos (o #tooltip-grafico do legado): segue o cursor
   no hover e ancora no elemento com foco de teclado. Um por página. */

const ContextoTooltip = createContext({ mostrar: () => {}, esconder: () => {} });

export function TooltipProvider({ children }) {
  const [estado, definir] = useState(null); // {valor, rotulo, x, y}
  const [posicao, definirPosicao] = useState(null);
  const ref = useRef(null);

  const mostrar = useCallback((valor, rotulo, x, y) => {
    definir({ valor, rotulo, x, y });
  }, []);

  const esconder = useCallback(() => definir(null), []);

  // posiciona com a largura real (clamp na borda direita), como o legado
  useEffect(() => {
    if (!estado) return;
    const largura = ref.current?.offsetWidth || 140;
    definirPosicao({
      left: Math.min(estado.x + 12, window.innerWidth - largura - 12),
      top: estado.y + 14,
    });
  }, [estado]);

  return (
    <ContextoTooltip.Provider value={{ mostrar, esconder }}>
      {children}
      {estado && (
        <div
          ref={ref}
          className="tooltip-grafico"
          style={posicao
            ? { left: posicao.left, top: posicao.top }
            : { visibility: 'hidden' }}
        >
          <strong>{estado.valor}</strong> {estado.rotulo}
        </div>
      )}
    </ContextoTooltip.Provider>
  );
}

export function useTooltipGrafico() {
  return useContext(ContextoTooltip);
}
