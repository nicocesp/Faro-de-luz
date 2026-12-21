import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RecoveryService } from '../../src/modules/auth/recovery.service.js';
import {
  createTestApp,
  ensureSeed,
  ORIGIN,
  PASSWORD,
  resetAccessData,
  seedUser,
  type TestApp,
} from './support/harness.js';

/**
 * Prueba de extremo a extremo sobre HTTPS real (TLS local con certificado
 * autofirmado de un día): la cookie Secure __Host- viaja y se reenvía tal como
 * lo haría el navegador detrás del proxy HTTPS, sin relajar sus atributos.
 * Además captura el registro del servidor y comprueba que no contiene secretos.
 */
const hasOpenssl = spawnSync('openssl', ['version']).status === 0;

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

describe.skipIf(!hasOpenssl)('sesión sobre HTTPS real y registros sin secretos', () => {
  let dir: string;
  let t: TestApp;
  let base: string;
  let ca: string;
  const logs: string[] = [];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'faro-tls-'));
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost,IP:127.0.0.1',
        '-keyout',
        join(dir, 'key.pem'),
        '-out',
        join(dir, 'cert.pem'),
      ],
      { stdio: 'ignore' },
    );
    ca = readFileSync(join(dir, 'cert.pem'), 'utf8');
    await ensureSeed();
    await resetAccessData();
    t = await createTestApp(
      { LOG_LEVEL: 'info' },
      {
        https: { key: readFileSync(join(dir, 'key.pem'), 'utf8'), cert: ca },
        logStream: { write: (line) => logs.push(line) },
      },
    );
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const address = t.app.getHttpServer().address();
    base = `https://localhost:${String(typeof address === 'object' && address ? address.port : 0)}`;
  });

  afterAll(async () => {
    await t.close();
    await resetAccessData();
    rmSync(dir, { recursive: true, force: true });
  });

  function call(
    method: string,
    path: string,
    headers: Record<string, string> = {},
    body?: unknown,
  ): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const req = request(
        `${base}/api/v1${path}`,
        {
          method,
          ca,
          headers: {
            origin: ORIGIN,
            ...headers,
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk: Buffer) => (data += chunk.toString()));
          res.on('end', () => {
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data });
          });
        },
      );
      req.on('error', reject);
      if (body) req.write(JSON.stringify(body));
      req.end();
    });
  }

  it('login, Me, CSRF, cambio de contraseña y logout con la cookie Secure sobre TLS', async () => {
    await seedUser({ email: 'tls@example.invalid', role: 'ADMIN' });
    const login = await call(
      'POST',
      '/auth/login',
      {},
      { email: 'tls@example.invalid', password: PASSWORD },
    );
    expect(login.status).toBe(200);
    const setCookie = String(login.headers['set-cookie']);
    expect(setCookie).toMatch(
      /^__Host-faro_session=[\w-]{43}; Max-Age=28800; Path=\/; Secure; HttpOnly; SameSite=Lax$/,
    );
    const cookie = setCookie.split(';')[0] ?? '';
    const token = cookie.split('=')[1] ?? '';
    expect(login.headers['strict-transport-security']).toBeDefined();

    const me = await call('GET', '/auth/me', { cookie });
    expect(me.status).toBe(200);
    expect(me.headers['cache-control']).toBe('no-store');
    const csrf = JSON.parse((await call('GET', '/auth/csrf', { cookie })).body) as {
      csrfToken: string;
    };

    await call('POST', '/auth/recovery', {}, { email: 'tls@example.invalid' });
    await t.app.get(RecoveryService).settled();
    const recoveryToken = t.mail.tokenFor('tls@example.invalid');

    const changed = await call(
      'POST',
      '/auth/password',
      { cookie, 'x-csrf-token': csrf.csrfToken },
      { currentPassword: PASSWORD, newPassword: 'nueva-clave-sobre-tls-1' },
    );
    expect(changed.status).toBe(204);
    expect(String(changed.headers['set-cookie'])).toContain('Max-Age=0');
    expect((await call('GET', '/auth/me', { cookie })).status).toBe(401);

    const again = await call(
      'POST',
      '/auth/login',
      {},
      { email: 'tls@example.invalid', password: 'nueva-clave-sobre-tls-1' },
    );
    const cookie2 = String(again.headers['set-cookie']).split(';')[0] ?? '';
    const csrf2 = JSON.parse((await call('GET', '/auth/csrf', { cookie: cookie2 })).body) as {
      csrfToken: string;
    };
    expect(
      (await call('POST', '/auth/logout', { cookie: cookie2, 'x-csrf-token': csrf2.csrfToken }))
        .status,
    ).toBe(204);
    expect((await call('GET', '/auth/me', { cookie: cookie2 })).status).toBe(401);

    // Registros: hay líneas de solicitudes, pero ningún secreto.
    const output = logs.join('');
    expect(output).toContain('"requestId"');
    for (const secret of [
      PASSWORD,
      'nueva-clave-sobre-tls-1',
      token,
      cookie2.split('=')[1] ?? '',
      csrf.csrfToken,
      csrf2.csrfToken,
      recoveryToken,
      '$argon2id$',
    ]) {
      expect(output).not.toContain(secret);
    }
  });
});
