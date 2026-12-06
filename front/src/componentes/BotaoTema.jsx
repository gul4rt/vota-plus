/* Tema claro/escuro. O valor inicial é aplicado por script inline no <head>
   da página (antes do React montar — sem flash); este botão só alterna. */

export default function BotaoTema() {
  function alternar() {
    const atual = document.documentElement.dataset.theme === 'escuro' ? 'claro' : 'escuro';
    document.documentElement.dataset.theme = atual;
    try {
      localStorage.setItem('votaplus-tema', atual);
    } catch {
      /* sem localStorage (modo privado): só não persiste */
    }
  }

  return (
    <button id="botao-tema" className="botao-tema" aria-label="Alternar tema claro/escuro" onClick={alternar}>
      ◐
    </button>
  );
}
