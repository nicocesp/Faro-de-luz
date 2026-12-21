// Prueba de humo del arranque compilado (F01-H03). Requiere `npm run build`.
// Ejecuta el comando exacto de "start:prod" en un directorio temporal que imita
// la carpeta backend/ (con o sin .env), sin tocar el .env del desarrollador.
// Uso: npm run test:smoke
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const backendDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = JSON.parse(readFileSync(join(backendDir, 'package.json'), 'utf8')).scripts[
  'start:prod'
];
const [binary, ...args] = script.split(' ');

// La prueba no usa la base: Prisma conecta de forma diferida (puerto cerrado).
const DATABASE_URL = 'postgresql://faro:x@127.0.0.1:1/faro_smoke_sin_conexion';

const tempDirs = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function workDir(envFile) {
  const dir = mkdtempSync(join(tmpdir(), 'faro-start-prod-'));
  tempDirs.push(dir);
  symlinkSync(join(backendDir, 'dist'), join(dir, 'dist'), 'junction');
  if (envFile !== undefined) writeFileSync(join(dir, '.env'), envFile);
  return dir;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Entorno sin las variables de la aplicación, como un proceso recién lanzado. */
function cleanEnv(extra = {}) {
  return { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', ...extra };
}

function start(cwd, env) {
  assert.equal(binary, 'node', `start:prod debe usar node: "${script}"`);
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
  return { child, exited, output: () => output };
}

async function waitForHealth(port, exited) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const running = await Promise.race([exited.then(() => false), Promise.resolve(true)]);
    if (!running) throw new Error('El proceso terminó antes de responder');
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/health`);
      return { status: response.status, body: await response.json() };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error('El backend no respondió en 10 s');
}

describe(`npm run start:prod ("${script}")`, () => {
  it('carga backend/.env, responde en /health y se apaga con código 0', async () => {
    const port = await freePort();
    const cwd = workDir(
      `ALLOWED_ORIGINS=http://localhost:4200\nDATABASE_URL=${DATABASE_URL}\nPORT=${port}\nLOG_LEVEL=warn\n`,
    );
    const app = start(cwd, cleanEnv());
    const health = await waitForHealth(port, app.exited);
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { status: 'ok' });
    app.child.kill('SIGTERM');
    assert.equal(await app.exited, process.platform === 'win32' ? null : 0, app.output());
  });

  it('sin .env ni variables exportadas, se detiene con código 1 y nombra la variable', async () => {
    const app = start(workDir(undefined), cleanEnv());
    assert.equal(await app.exited, 1);
    assert.match(app.output(), /ALLOWED_ORIGINS/);
    assert.match(app.output(), /DATABASE_URL/);
  });

  it('con .env inválido mantiene la validación obligatoria', async () => {
    const app = start(
      workDir(`ALLOWED_ORIGINS=http://localhost:4200/ruta\nDATABASE_URL=${DATABASE_URL}\n`),
      cleanEnv(),
    );
    assert.equal(await app.exited, 1);
    assert.match(app.output(), /ALLOWED_ORIGINS/);
  });

  it('sin .env usa las variables exportadas por el entorno (hosting)', async () => {
    const port = await freePort();
    const env = cleanEnv({
      ALLOWED_ORIGINS: 'http://localhost:4200',
      DATABASE_URL,
      PORT: String(port),
      LOG_LEVEL: 'warn',
    });
    const app = start(workDir(undefined), env);
    const health = await waitForHealth(port, app.exited);
    assert.equal(health.status, 200);
    app.child.kill('SIGTERM');
    await app.exited;
  });
});
