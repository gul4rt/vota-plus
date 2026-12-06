import { createRoot } from 'react-dom/client';
import { SessaoProvider } from '../componentes/Sessao.jsx';
import { ToastProvider } from '../componentes/Toast.jsx';
import { TooltipProvider } from '../componentes/Tooltip.jsx';
import { ModalContaProvider } from '../componentes/ModalConta.jsx';
import Navbar from '../componentes/Navbar.jsx';
import Rodape from '../componentes/Rodape.jsx';
import PaginaConsulta from '../paginas/Consulta.jsx';

createRoot(document.getElementById('raiz')).render(
  <SessaoProvider>
    <ToastProvider>
      <TooltipProvider>
        <ModalContaProvider>
          <Navbar pagina="consulta" />
          <PaginaConsulta />
          <Rodape />
        </ModalContaProvider>
      </TooltipProvider>
    </ToastProvider>
  </SessaoProvider>
);
