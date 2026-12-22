import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Validación privada sobre PostgreSQL: exige los documentos originales.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/private/**/*.private-spec.ts'],
    globalSetup: ['test/contract/require-originals.ts', 'test/integration/global-setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
