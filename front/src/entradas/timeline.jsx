import { createRoot } from 'react-dom/client';
import { SessaoProvider } from '../componentes/Sessao.jsx';
import { ToastProvider } from '../componentes/Toast.jsx';
import { ModalContaProvider } from '../componentes/ModalConta.jsx';
import Navbar from '../componentes/Navbar.jsx';
import Rodape from '../componentes/Rodape.jsx';
import PaginaTimeline from '../paginas/Timeline.jsx';

createRoot(document.getElementById('raiz')).render(
  <SessaoProvider>
    <ToastProvider>
      <ModalContaProvider>
        <Navbar pagina="timeline" />
        <PaginaTimeline />
        <Rodape />
      </ModalContaProvider>
    </ToastProvider>
  </SessaoProvider>
);
