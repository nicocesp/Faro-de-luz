// Prueba de humo del comando compilado `npm run bootstrap:owner` (F3-03).
// Sin terminal interactiva el comando se niega antes de leer configuración o
// conectar a la base: la contraseña nunca puede llegar por tubería.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const backendDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = JSON.parse(readFileSync(join(backendDir, 'package.json'), 'utf8')).scripts[
  'bootstrap:owner'
];
const [binary, ...args] = script.split(' ');

describe('bootstrap:owner compilado', () => {
  it('rechaza una entrada que no es terminal (contraseña por tubería) sin tocar la base', () => {
    assert.equal(binary, 'node');
    const result = spawnSync(process.execPath, args, {
      cwd: backendDir,
      input: 'Nombre\nowner@example.invalid\nclave-por-tuberia-123\nclave-por-tuberia-123\n',
      env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '' },
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /requiere una terminal interactiva/);
    assert.doesNotMatch(result.stdout + result.stderr, /clave-por-tuberia/);
  });
});
