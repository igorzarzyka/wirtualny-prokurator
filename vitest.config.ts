import path from 'path';
import { defineConfig } from 'vitest/config';

// Konfiguracja osobna od vite.config.ts — testy logiki czystej nie potrzebują pluginów Reacta
// ani proxy /api do serwera, a żaden test nie może przypadkiem zawołać prawdziwego modelu.
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
