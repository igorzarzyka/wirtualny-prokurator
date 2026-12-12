import { defineConfig } from 'vitest/config';

// Osobna konfiguracja testów: bez pluginów Reacta i bez proxy /api, żeby żaden test nie wołał modelu.
export default defineConfig({
  test: {
    environment: 'node',
    // Testy jednostkowe i integracyjne leżą osobno od kodu aplikacji.
    include: ['tests/**/*.test.ts'],
  },
});
