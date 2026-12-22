#!/usr/bin/env node
// Validación completa local: backend, integración con PostgreSQL, frontend y Docker
// Compose. Sin argumentos es la validación pública (la misma que la CI).
// Con --private añade la comparación con los documentos originales (docs/vigente/),
// que no se publican; si faltan, falla.
// Uso: node scripts/verify.mjs   (requiere npm ci en backend y frontend, backend/.env
// con TEST_DATABASE_URL, `docker compose up -d --wait` y `npm run db:test:provision`)
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const isPrivate = process.argv.includes('--private');

const steps = [
  [
    isPrivate ? 'Backend (validación privada)' : 'Backend (validación pública)',
    isPrivate ? 'npm run verify:private' : 'npm run verify',
    join(root, 'backend'),
  ],
  ['Backend: integración con PostgreSQL', 'npm run test:integration', join(root, 'backend')],
  ...(isPrivate
    ? [
        [
          'Backend: integridad original (privada)',
          'npm run test:integration:private',
          join(root, 'backend'),
        ],
      ]
    : []),
  ['Frontend', 'npm run verify', join(root, 'frontend')],
  ['Docker Compose', 'docker compose --env-file .env.example config --quiet', root],
];

const results = steps.map(([name, command, cwd]) => {
  console.log(`\n=== ${name}: ${command}`);
  const { status } = spawnSync(command, { cwd, stdio: 'inherit', shell: true });
  return { name, ok: status === 0 };
});

console.log('\n=== Resumen');
for (const { name, ok } of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
