// Recorrido real en Chrome sin interfaz (Fase 03): ingreso, panel con permisos,
// invitación, cambio de contraseña, recuperación y cierre de sesión.
//
// No forma parte de `npm run verify`: necesita el backend y `ng serve` en marcha
// contra una base local DESECHABLE con un propietario sintético. Pasos en
// docs/operacion/autenticacion.md («Recorrido en navegador»).
//
// Variables: APP_URL (http://localhost:4200), MAIL_DIR (buzón de archivos del
// backend), OWNER_EMAIL y OWNER_PASSWORD (propietario sintético), CHROME_BIN,
// EVIDENCE_DIR (capturas, opcional).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APP_URL = process.env.APP_URL ?? 'http://localhost:4200';
const MAIL_DIR = required('MAIL_DIR');
const OWNER_EMAIL = required('OWNER_EMAIL');
const OWNER_PASSWORD = required('OWNER_PASSWORD');
const CHROME_BIN = process.env.CHROME_BIN ?? '/usr/bin/google-chrome';
const EVIDENCE_DIR = process.env.EVIDENCE_DIR;
const EDITOR_EMAIL = 'editor.navegador@example.invalid';

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable ${name}`);
  return value;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];

// --- Chrome DevTools Protocol mínimo ---------------------------------------
const profile = mkdtempSync(join(tmpdir(), 'faro-chrome-'));
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(
  CHROME_BIN,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--no-first-run',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

let socket;
let nextId = 0;
const pending = new Map();
const consoleErrors = [];

async function connect() {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = targets.find((target) => target.type === 'page');
      if (page) {
        socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          socket.onopen = resolve;
          socket.onerror = reject;
        });
        socket.onmessage = ({ data }) => {
          const message = JSON.parse(String(data));
          if (message.id && pending.has(message.id)) {
            pending.get(message.id)(message);
            pending.delete(message.id);
          } else if (message.method === 'Runtime.exceptionThrown') {
            consoleErrors.push(message.params.exceptionDetails.text);
          } else if (
            message.method === 'Runtime.consoleAPICalled' &&
            message.params.type === 'error'
          ) {
            consoleErrors.push(message.params.args.map((arg) => arg.value).join(' '));
          }
        };
        return;
      }
    } catch {
      // Chrome todavía no escucha.
    }
    await sleep(200);
  }
  throw new Error('No se pudo conectar con Chrome');
}

function send(method, params = {}) {
  const id = ++nextId;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    pending.set(id, (message) =>
      message.error ? reject(new Error(message.error.message)) : resolve(message.result),
    );
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}

async function waitFor(description, expression, timeout = 10_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await evaluate(expression).catch(() => false)) return;
    await sleep(100);
  }
  throw new Error(`Tiempo agotado esperando: ${description}`);
}

async function go(url) {
  await send('Page.navigate', { url });
  await waitFor('carga de la página', `document.readyState === 'complete'`);
}

const h1 = () => evaluate(`document.querySelector('h1')?.textContent?.trim() ?? null`);
const path = () => evaluate(`location.pathname + location.search + location.hash`);

async function fill(values) {
  await evaluate(`(() => {
    const values = ${JSON.stringify(values)};
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const [id, value] of Object.entries(values)) {
      const input = document.getElementById(id);
      if (!input) throw new Error('Falta el campo ' + id);
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('blur', { bubbles: true }));
    }
  })()`);
}

const submit = () => evaluate(`document.querySelector('form button[type=submit]').click()`);

async function screenshot(name) {
  if (!EVIDENCE_DIR) return;
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(EVIDENCE_DIR, `${name}.png`), Buffer.from(data, 'base64'));
}

async function step(name, body) {
  try {
    await body();
    results.push({ name, status: 'PASS' });
    console.log(`PASS  ${name}`);
  } catch (error) {
    results.push({ name, status: 'FAIL', error: String(error) });
    console.log(`FAIL  ${name}\n      ${String(error)}`);
    await screenshot(`fallo-${results.length}`).catch(() => undefined);
    throw error;
  }
}

function latestToken(to, path) {
  const files = readdirSync(MAIL_DIR)
    .filter((file) => file.endsWith('.json'))
    .sort();
  for (const file of files.reverse()) {
    const mail = JSON.parse(readFileSync(join(MAIL_DIR, file), 'utf8'));
    const body = JSON.stringify(mail);
    if (body.includes(to) && body.includes(path)) {
      const match = /#token=([\w-]+)/.exec(body);
      if (match) return match[1];
    }
  }
  throw new Error(`No hay correo para ${to} con ${path}`);
}

async function login(email, password) {
  await go(`${APP_URL}/cms/ingresar`);
  await waitFor('formulario de ingreso', `!!document.getElementById('email')`);
  await fill({ email, password });
  await submit();
}

async function sessionCookie() {
  const { cookies } = await send('Network.getCookies', { urls: [APP_URL] });
  return cookies.find((cookie) => cookie.name === '__Host-faro_session');
}

async function apiStatus(path) {
  return evaluate(`fetch('/api/v1${path}').then((r) => r.status)`);
}

// --- Recorrido ---------------------------------------------------------------
try {
  if (EVIDENCE_DIR) mkdirSync(EVIDENCE_DIR, { recursive: true });
  await connect();
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');

  await step('sin sesión, /cms lleva a Iniciar sesión conservando el destino', async () => {
    await go(`${APP_URL}/cms`);
    await waitFor(
      'pantalla de ingreso',
      `document.querySelector('h1')?.textContent === 'Iniciar sesión'`,
    );
    assert.equal(await path(), '/cms/ingresar?volver=%2Fcms');
    await screenshot('01-ingresar');
  });

  await step('credenciales incorrectas: mensaje genérico anunciado (role=alert)', async () => {
    await fill({ email: OWNER_EMAIL, password: 'no-es-la-clave' });
    await submit();
    await waitFor('alerta', `!!document.querySelector('[role=alert]')`);
    assert.equal(
      await evaluate(`document.querySelector('[role=alert]').textContent.trim()`),
      'Correo o contraseña incorrectos.',
    );
    assert.equal(await evaluate(`document.getElementById('password').value`), '');
  });

  await step('ingreso del propietario: panel con 27 permisos y cookie __Host- segura', async () => {
    await fill({ password: OWNER_PASSWORD });
    await submit();
    await waitFor(
      'panel',
      `document.querySelector('h1')?.textContent === 'Panel de administración'`,
    );
    assert.equal(await path(), '/cms');
    await waitFor(
      'permisos',
      `document.querySelectorAll('[data-testid=permissions] li').length === 27`,
    );
    const cookie = await sessionCookie();
    assert.ok(cookie, 'falta la cookie de sesión');
    assert.equal(cookie.httpOnly, true);
    assert.equal(cookie.secure, true);
    assert.equal(cookie.sameSite, 'Lax');
    assert.equal(cookie.path, '/');
    assert.equal(cookie.session, false);
    assert.equal(await evaluate(`document.cookie`), '', 'la cookie no debe ser legible por JS');
    assert.equal(await evaluate(`localStorage.length + sessionStorage.length`), 0);
    await screenshot('02-panel-propietario');
  });

  await step('recargar conserva la sesión (cookie) sin guardar nada en el navegador', async () => {
    await go(`${APP_URL}/cms`);
    await waitFor(
      'panel tras recargar',
      `document.querySelector('h1')?.textContent === 'Panel de administración'`,
    );
    assert.equal(await evaluate(`localStorage.length + sessionStorage.length`), 0);
  });

  await step(
    'el propietario invita a un editor (API con CSRF desde la sesión del navegador)',
    async () => {
      const status = await evaluate(`(async () => {
      const { csrfToken } = await (await fetch('/api/v1/auth/csrf')).json();
      const response = await fetch('/api/v1/cms/users/invitations', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
        body: JSON.stringify({ displayName: 'Editor del navegador', email: '${EDITOR_EMAIL}', role: 'EDITOR', overrides: [] }),
      });
      const noCsrf = await fetch('/api/v1/cms/users/invitations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ displayName: 'Sin CSRF', email: 'sin.csrf@example.invalid', role: 'EDITOR', overrides: [] }),
      });
      return [response.status, noCsrf.status];
    })()`);
      assert.deepEqual(status, [201, 403]);
    },
  );

  await step('cerrar sesión: vuelve a ingresar con aviso y la cookie deja de valer', async () => {
    await evaluate(
      `[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Cerrar sesión')).click()`,
    );
    await waitFor('pantalla de ingreso', `location.pathname === '/cms/ingresar'`);
    assert.equal(await path(), '/cms/ingresar?aviso=salida');
    assert.equal(
      await evaluate(`document.querySelector('[role=status]').textContent.trim()`),
      'Cerraste la sesión.',
    );
    assert.equal(await apiStatus('/auth/me'), 401);
    assert.equal(await sessionCookie(), undefined);
  });

  await step('aceptar invitación: el token sale de la URL y la cuenta queda activa', async () => {
    const token = latestToken(EDITOR_EMAIL, '/cms/invitacion');
    await go(`${APP_URL}/cms/invitacion#token=${token}`);
    await waitFor(
      'pantalla de invitación',
      `document.querySelector('h1')?.textContent === 'Aceptar invitación'`,
    );
    assert.equal(
      await path(),
      '/cms/invitacion',
      'el token debe desaparecer de la barra de direcciones',
    );
    await screenshot('03-aceptar-invitacion');
    await fill({ password: 'frase-del-editor-2026', confirmation: 'frase-distinta-2026' });
    await submit();
    await waitFor('error de confirmación', `!!document.getElementById('confirmation-error')`);
    await fill({ confirmation: 'frase-del-editor-2026' });
    await submit();
    await waitFor('ingreso tras invitación', `location.search === '?aviso=invitacion'`);
  });

  await step('ingreso del editor: panel con sus 4 permisos', async () => {
    await login(EDITOR_EMAIL, 'frase-del-editor-2026');
    await waitFor(
      'panel del editor',
      `document.querySelectorAll('[data-testid=permissions] li').length === 4`,
    );
    assert.match(
      await evaluate(`document.querySelector('[data-testid=session-user]').textContent`),
      /Editor del navegador · Editor/,
    );
  });

  await step('el editor no puede administrar colaboradores (403 de la API)', async () => {
    assert.equal(await apiStatus('/cms/users'), 403);
    assert.equal(await apiStatus('/cms/audit'), 403);
  });

  await step('cambiar contraseña: cierra todas las sesiones y pide ingresar de nuevo', async () => {
    await go(`${APP_URL}/cms/cuenta/contrasena`);
    await waitFor(
      'formulario',
      `document.querySelector('h1')?.textContent === 'Cambiar contraseña'`,
    );
    await screenshot('04-cambiar-contrasena');
    await fill({
      current: 'frase-del-editor-2026',
      new: 'nueva-frase-del-editor-2026',
      confirmation: 'nueva-frase-del-editor-2026',
    });
    await submit();
    await waitFor('ingreso tras cambio', `location.search === '?aviso=contrasena'`);
    assert.equal(await apiStatus('/auth/me'), 401);
  });

  await step(
    'recuperar acceso: respuesta neutra, enlace con token y nueva contraseña',
    async () => {
      await go(`${APP_URL}/cms/recuperar`);
      await waitFor('formulario', `!!document.getElementById('email')`);
      await fill({ email: EDITOR_EMAIL });
      await submit();
      await waitFor('mensaje neutro', `!!document.querySelector('[role=status]')`);
      await screenshot('05-recuperar');
      let token;
      for (let attempt = 0; attempt < 50 && !token; attempt++) {
        try {
          token = latestToken(EDITOR_EMAIL, '/cms/recuperar/nueva');
        } catch {
          await sleep(100);
        }
      }
      assert.ok(token, 'no llegó el correo de recuperación');
      await go(`${APP_URL}/cms/recuperar/nueva#token=${token}`);
      await waitFor(
        'pantalla',
        `document.querySelector('h1')?.textContent === 'Crear una contraseña nueva'`,
      );
      assert.equal(await path(), '/cms/recuperar/nueva');
      await fill({ password: 'frase-recuperada-2026', confirmation: 'frase-recuperada-2026' });
      await submit();
      await waitFor('ingreso tras recuperar', `location.search === '?aviso=restablecida'`);
      await login(EDITOR_EMAIL, 'frase-recuperada-2026');
      await waitFor(
        'panel',
        `document.querySelector('h1')?.textContent === 'Panel de administración'`,
      );
    },
  );

  await step('el mismo enlace de recuperación no sirve dos veces', async () => {
    const token = latestToken(EDITOR_EMAIL, '/cms/recuperar/nueva');
    await go(`${APP_URL}/cms/recuperar/nueva#token=${token}`);
    await waitFor('formulario', `!!document.getElementById('password')`);
    await fill({ password: 'otra-frase-mas-2026', confirmation: 'otra-frase-mas-2026' });
    await submit();
    await waitFor('alerta', `!!document.querySelector('[role=alert]')`);
    assert.match(
      await evaluate(`document.querySelector('[role=alert]').textContent`),
      /no es válido o ya venció/,
    );
  });

  await step('sin errores de JavaScript en la consola', async () => {
    // Las respuestas 401/403/422 esperadas aparecen como errores de red, no de JS.
    const jsErrors = consoleErrors.filter(
      (text) => !/Failed to load resource|status of 4\d\d/.test(text),
    );
    assert.deepEqual(jsErrors, []);
  });
} finally {
  socket?.close();
  chrome.kill('SIGTERM');
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
  const failed = results.filter((result) => result.status !== 'PASS').length;
  console.log(`\n${results.length - failed}/${results.length} pasos PASS`);
  if (EVIDENCE_DIR)
    writeFileSync(join(EVIDENCE_DIR, 'resultado.json'), JSON.stringify(results, null, 2));
  process.exitCode = failed ? 1 : 0;
}
