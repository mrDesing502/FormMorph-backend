import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    // La primera ejecución descarga el binario de mongod.
    hookTimeout: 120_000,
  },
});
