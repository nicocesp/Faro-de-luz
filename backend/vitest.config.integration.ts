import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Pruebas sobre PostgreSQL real (TEST_DATABASE_URL). Lee backend/.env si
// existe; las variables exportadas (CI) tienen prioridad.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/integration/**/*.integration-spec.ts'],
    globalSetup: ['test/integration/global-setup.ts'],
    // Comparten una base: se ejecutan en serie.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
