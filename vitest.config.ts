import path from 'path';
import { defineConfig } from 'vitest/config';

// Konfiguracja osobna od vite.config.ts — ten drugi ładuje .env i montuje plugin
// proxy LLM (server/llmProxyPlugin.ts), co jest niepotrzebne (i niebezpieczne do
// przypadkowego triggerowania) w samym uruchomieniu testów logiki czystej.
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
