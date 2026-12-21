// Pruebas HTTP de regresión sobre el build compilado (npm run build antes).
// Arrancan el servidor SSR real y comprueban renderizado y Cache-Control.
// Uso: npm run test:http
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const browserDir = join(root, 'dist', 'frontend', 'browser');
const serverEntry = join(root, 'dist', 'frontend', 'server', 'server.mjs');

const IMMUTABLE = 'public, max-age=31536000, immutable';

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

let child;
let baseUrl;

before(async () => {
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [serverEntry], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('El servidor SSR no arrancó en 15 s')), 15_000);
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('escuchando')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('exit', (code) => reject(new Error(`El servidor SSR terminó con código ${code}`)));
  });
});

after(() => {
  child?.kill('SIGTERM');
});

const get = (path) => fetch(`${baseUrl}${path}`, { redirect: 'manual' });

describe('renderizado', () => {
  it('/ se renderiza en el servidor (SSR) sin caché', async () => {
    const response = await get('/');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const html = await response.text();
    assert.match(html, /ng-server-context="ssr"/);
    assert.match(html, /<h1>Faro de Luz<\/h1>/);
  });

  it('/cms entrega la página base CSR sin contenido renderizado y sin caché', async () => {
    const response = await get('/cms');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const html = await response.text();
    assert.match(html, /<app-root><\/app-root>/);
    assert.doesNotMatch(html, /Panel de administración/);
  });

  it('Fase 03: las pantallas del CMS no se renderizan en el servidor ni llevan datos privados', async () => {
    const paths = [
      '/cms/ingresar',
      '/cms/recuperar',
      '/cms/recuperar/nueva',
      '/cms/invitacion',
      '/cms/cuenta/contrasena',
    ];
    for (const path of paths) {
      // Con una cookie de sesión cualquiera: el servidor SSR no la usa ni la refleja.
      const response = await fetch(`${baseUrl}${path}`, {
        headers: { cookie: '__Host-faro_session=valor-sintetico-no-valido' },
      });
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('cache-control'), 'no-store', path);
      assert.equal(response.headers.get('set-cookie'), null, path);
      const html = await response.text();
      assert.match(html, /<app-root><\/app-root>/, path);
      assert.doesNotMatch(
        html,
        /ng-state|TransferState|csrfToken|permissions|valor-sintetico/,
        path,
      );
      assert.doesNotMatch(html, /Iniciar sesión|Cambiar contraseña/, path);
    }
  });

  it('una ruta inexistente responde 404 renderizado en el servidor', async () => {
    const response = await get('/no-existe');
    assert.equal(response.status, 404);
    assert.match(await response.text(), /Página no encontrada/);
  });

  it('no expone la cabecera X-Powered-By', async () => {
    const response = await get('/');
    assert.equal(response.headers.get('x-powered-by'), null);
  });
});

describe('política de caché de archivos estáticos (F01-H02)', () => {
  it('/index.csr.html no se almacena', async () => {
    const response = await get('/index.csr.html');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });

  it('/favicon.ico (sin hash) se revalida', async () => {
    const response = await get('/favicon.ico');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-cache');
    assert.ok(response.headers.get('etag'), 'debe enviar ETag para revalidar');
  });

  it('los bundles versionados por hash se almacenan un año', async () => {
    const hashed = readdirSync(browserDir).filter((file) =>
      /^(main|styles)-.+\.(js|css)$/.test(file),
    );
    assert.ok(hashed.length >= 2, 'el build debe contener main-*.js y styles-*.css');
    for (const file of hashed) {
      const response = await get(`/${file}`);
      assert.equal(response.status, 200, file);
      assert.equal(response.headers.get('cache-control'), IMMUTABLE, file);
    }
  });

  it('un favicon revalidado responde 304', async () => {
    const first = await get('/favicon.ico');
    const etag = first.headers.get('etag');
    // node:http y no fetch: fetch añade "Cache-Control: no-cache" a las solicitudes
    // condicionales y eso obliga al servidor a responder 200.
    const status = await new Promise((resolve, reject) => {
      request(`${baseUrl}/favicon.ico`, { headers: { 'if-none-match': etag } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
        .once('error', reject)
        .end();
    });
    assert.equal(status, 304);
  });
});
