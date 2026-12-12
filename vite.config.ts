import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // /api/* przekazujemy do Flaska (server/app.py, port 5000), więc CORS nie jest potrzebny.
    proxy: {
      '/api': 'http://127.0.0.1:5000',
    },
  },
});
