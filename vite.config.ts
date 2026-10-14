import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR można wyłączyć zmienną środowiskową DISABLE_HMR=true.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Backend to Flask (server/app.py, port 5000) — Vite tylko przekazuje
      // żądania /api/* do niego. To transfer serwer-serwer, nie przeglądarka<->Flask
      // bezpośrednio, więc CORS nie jest potrzebny (przeglądarka mówi zawsze do originu Vite).
      proxy: {
        '/api': 'http://127.0.0.1:5000',
      },
    },
  };
});
