import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR można wyłączyć przez DISABLE_HMR=true.
      hmr: process.env.DISABLE_HMR !== 'true',
      // /api/* przekazujemy do Flaska (server/app.py, port 5000), więc CORS nie jest potrzebny.
      proxy: {
        '/api': 'http://127.0.0.1:5000',
      },
    },
  };
});
