import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Multi-página (MPA): uma entrada por página, espelhando a arquitetura atual.
// A migração gradual troca uma página por vez; páginas ainda não migradas
// usam o HTML legado + app.js via public/. O style.css é compartilhado:
// páginas migradas o importam como módulo; as legadas o referenciam de public/.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        index: resolve('index.html'),
        consulta: resolve('consulta.html'),
        timeline: resolve('timeline.html'),
        insights: resolve('insights.html'),
      },
    },
  },
  server: {
    port: 5173,
    // durante o desenvolvimento, /api e estáticos vêm do ServidorWeb (:8080)
    proxy: {
      '/api': 'http://localhost:8080',
    },
  },
});

function resolve(path) {
  return new URL(path, import.meta.url).pathname;
}
