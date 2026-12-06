import { createRoot } from 'react-dom/client';
import { SessaoProvider } from '../componentes/Sessao.jsx';
import { ToastProvider } from '../componentes/Toast.jsx';
import { ModalContaProvider } from '../componentes/ModalConta.jsx';
import Navbar from '../componentes/Navbar.jsx';
import Rodape from '../componentes/Rodape.jsx';
import PaginaIndex from '../paginas/Index.jsx';

createRoot(document.getElementById('raiz')).render(
  <SessaoProvider>
    <ToastProvider>
      <ModalContaProvider>
        <Navbar pagina="inicio" />
        <PaginaIndex />
        <Rodape />
      </ModalContaProvider>
    </ToastProvider>
  </SessaoProvider>
);
