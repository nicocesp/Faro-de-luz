import { sha256Hex } from '../../src/common/security/secret-token.js';
import { PasswordHasher } from '../../src/common/security/password-hasher.js';
import { withPg } from './test-database.js';
import {
  accessSnapshot,
  cookieFrom,
  count,
  createTestApp,
  ensureSeed,
  Http,
  PASSWORD,
  resetAccessData,
  seedUser,
  target,
  type TestApp,
} from './support/harness.js';

let t: TestApp;
let http: Http;

beforeAll(async () => {
  await ensureSeed();
  t = await createTestApp({ TRUST_PROXY: '1' });
  http = new Http(t.app);
});
afterAll(async () => {
  await t.close();
  await resetAccessData();
});
beforeEach(async () => {
  await resetAccessData();
  t.mail.sent.length = 0;
  t.mail.failNext = 0;
  t.clock.now += 3_600_000; // ventana nueva del limitador en cada prueba
});

/** Cada prueba usa una IP propia (X-Forwarded-For con TRUST_PROXY=1). */
let ipCounter = 0;
const ip = () => ({ 'x-forwarded-for': `198.51.100.${String((ipCounter += 1) % 250)}` });

describe('login, sesión y Me (F3-04, API-T01)', () => {
  it('login correcto: 200 Me, cookie __Host- segura, sin secretos en JSON y solo SHA-256 guardado', async () => {
    const id = await seedUser({
      email: 'editor@example.invalid',
      role: 'EDITOR',
      displayName: 'Editora',
    });
    const response = await http.request('POST', '/auth/login', {
      body: { email: '  Editor@Example.INVALID ', password: PASSWORD },
      headers: ip(),
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const setCookie = String(response.headers['set-cookie']);
    expect(setCookie).toMatch(
      /^__Host-faro_session=[A-Za-z0-9_-]{43}; Max-Age=28800; Path=\/; Secure; HttpOnly; SameSite=Lax$/,
    );
    const me = response.json<Record<string, unknown>>();
    expect(Object.keys(me).sort()).toEqual([
      'displayName',
      'email',
      'expiresAt',
      'id',
      'permissions',
      'role',
    ]);
    expect(me).toMatchObject({
      id,
      email: 'editor@example.invalid',
      role: 'EDITOR',
      permissions: ['events.edit', 'media.use', 'news.edit', 'sermons.edit'],
    });
    const token = cookieFrom(response).split('=')[1] ?? '';
    expect(response.body).not.toContain(token);
    const stored = await withPg(
      target,
      async (c) =>
        (
          await c.query<{ token_hash: string; ttl: number }>(
            `SELECT token_hash, extract(epoch FROM expires_at - created_at)::int AS ttl FROM sessions`,
          )
        ).rows,
    );
    expect(stored).toEqual([{ token_hash: sha256Hex(token), ttl: 28_800 }]);
    expect(
      await count(`SELECT count(*) FROM audit_logs WHERE action = 'auth.login' AND actor_id = $1`, [
        id,
      ]),
    ).toBe(1);
  });

  it('INVITED, DISABLED, inexistente y contraseña errónea: mismo 401 genérico', async () => {
    await seedUser({ email: 'activo@example.invalid', role: 'EDITOR' });
    await seedUser({
      email: 'invitado@example.invalid',
      role: 'EDITOR',
      status: 'INVITED',
      password: null,
    });
    await seedUser({ email: 'desactivado@example.invalid', role: 'EDITOR', status: 'DISABLED' });
    const dummy = vi.spyOn(t.app.get(PasswordHasher), 'verifyDummy');
    const cases = [
      ['activo@example.invalid', 'otra-clave-equivocada'],
      ['invitado@example.invalid', PASSWORD],
      ['desactivado@example.invalid', PASSWORD],
      ['nadie@example.invalid', PASSWORD],
    ];
    const bodies = [];
    for (const [email, password] of cases) {
      const response = await http.request('POST', '/auth/login', {
        body: { email, password },
        headers: ip(),
      });
      expect(response.statusCode).toBe(401);
      expect(response.headers['set-cookie']).toBeUndefined();
      const body = response.json<Record<string, unknown>>();
      delete body['requestId'];
      bodies.push(body);
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect(bodies[0]).toEqual({
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Correo o contraseña incorrectos.',
    });
    // Sin hash (inexistente, invitado) se consume una verificación de relleno.
    expect(dummy).toHaveBeenCalledTimes(2);
    expect(await count('SELECT count(*) FROM sessions')).toBe(0);
  });

  it.each([
    ['propiedad desconocida', { email: 'a@example.invalid', password: 'x', extra: 1 }, 400],
    [
      'contraseña de 129 caracteres',
      { email: 'a@example.invalid', password: 'x'.repeat(129) },
      400,
    ],
    ['contraseña vacía', { email: 'a@example.invalid', password: '' }, 400],
    ['correo inválido', { email: 'no-es-correo', password: 'x' }, 400],
  ])('valida el DTO estrictamente: %s → %i', async (_case, body, status) => {
    const response = await http.request('POST', '/auth/login', { body, headers: ip() });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('GET /auth/me: cookie manipulada, sesión vencida, revocada o usuario desactivado → 401 y borra la cookie', async () => {
    const id = await seedUser({ email: 'editor@example.invalid', role: 'EDITOR' });
    const session = await http.login('editor@example.invalid', PASSWORD, ip());
    expect((await http.request('GET', '/auth/me', { session })).statusCode).toBe(200);

    const tampered = session.cookie.slice(0, -2) + (session.cookie.endsWith('AA') ? 'BB' : 'AA');
    for (const cookie of [
      tampered,
      '__Host-faro_session=corto',
      `faro_session=${session.cookie.split('=')[1] ?? ''}`,
    ]) {
      expect((await http.request('GET', '/auth/me', { cookie })).statusCode).toBe(401);
    }
    const cleared = await http.request('GET', '/auth/me', { cookie: tampered });
    expect(String(cleared.headers['set-cookie'])).toContain('Max-Age=0');

    await withPg(target, (c) =>
      c.query(`UPDATE users SET status = 'DISABLED' WHERE id = $1`, [id]),
    );
    expect((await http.request('GET', '/auth/me', { session })).statusCode).toBe(401);
    await withPg(target, (c) => c.query(`UPDATE users SET status = 'ACTIVE' WHERE id = $1`, [id]));
    expect((await http.request('GET', '/auth/me', { session })).statusCode).toBe(200);

    await withPg(target, (c) =>
      c.query(
        `UPDATE sessions SET created_at = now() - interval '9 hours', expires_at = now() - interval '1 hour'`,
      ),
    );
    expect((await http.request('GET', '/auth/me', { session })).statusCode).toBe(401);

    const second = await http.login('editor@example.invalid', PASSWORD, ip());
    await withPg(target, (c) =>
      c.query(`UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL`),
    );
    expect((await http.request('GET', '/auth/me', { session: second })).statusCode).toBe(401);
  });

  it('logout revoca la sesión persistida, borra la cookie y la cookie anterior deja de servir', async () => {
    await seedUser({ email: 'editor@example.invalid', role: 'EDITOR' });
    const session = await http.login('editor@example.invalid', PASSWORD, ip());
    const response = await http.request('POST', '/auth/logout', { session });
    expect(response.statusCode).toBe(204);
    expect(String(response.headers['set-cookie'])).toBe(
      '__Host-faro_session=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax',
    );
    expect(await count('SELECT count(*) FROM sessions WHERE revoked_at IS NOT NULL')).toBe(1);
    expect((await http.request('GET', '/auth/me', { session })).statusCode).toBe(401);
    expect((await http.request('GET', '/auth/csrf', { session })).statusCode).toBe(401);
    expect(await count(`SELECT count(*) FROM audit_logs WHERE action = 'auth.logout'`)).toBe(1);
  });
});

describe('CSRF y Origin (F3-05, API-T02)', () => {
  it('rechaza mutaciones autenticadas sin Origin, con otro Origin, sin token, con token inválido o de otra sesión, sin cambios', async () => {
    await seedUser({ email: 'owner@example.invalid', role: 'OWNER' });
    const a = await http.login('owner@example.invalid', PASSWORD, ip());
    const b = await http.login('owner@example.invalid', PASSWORD, ip());
    const invite = {
      displayName: 'Nueva',
      email: 'nueva@example.invalid',
      role: 'EDITOR',
      overrides: [],
    };
    const before = await accessSnapshot();
    const cases: [string, Parameters<Http['request']>[2], number, string][] = [
      ['sin Origin', { session: a, origin: null, body: invite }, 403, 'CSRF_INVALID'],
      [
        'Origin ajeno',
        { session: a, origin: 'https://atacante.example', body: invite },
        403,
        'CSRF_INVALID',
      ],
      ['sin token', { session: a, csrf: null, body: invite }, 403, 'CSRF_INVALID'],
      ['token inválido', { session: a, csrf: 'x'.repeat(43), body: invite }, 403, 'CSRF_INVALID'],
      ['token de otra sesión', { session: a, csrf: b.csrf, body: invite }, 403, 'CSRF_INVALID'],
      ['sin sesión', { csrf: a.csrf, body: invite }, 401, 'UNAUTHENTICATED'],
    ];
    for (const [name, options, status, code] of cases) {
      const response = await http.request('POST', '/cms/users/invitations', options);
      expect([name, response.statusCode, response.json<{ code: string }>().code]).toEqual([
        name,
        status,
        code,
      ]);
    }
    expect(await accessSnapshot()).toBe(before);
    expect(t.mail.sent).toHaveLength(0);
    const ok = await http.request('POST', '/cms/users/invitations', { session: a, body: invite });
    expect(ok.statusCode).toBe(201);
  });

  it('el token deja de valer cuando su sesión se revoca', async () => {
    await seedUser({ email: 'owner@example.invalid', role: 'OWNER' });
    const session = await http.login('owner@example.invalid', PASSWORD, ip());
    expect((await http.request('POST', '/auth/logout', { session })).statusCode).toBe(204);
    expect((await http.request('POST', '/auth/logout', { session })).statusCode).toBe(401);
  });

  it('las mutaciones anónimas exigen JSON y Origin exacto', async () => {
    const plain = await http.request('POST', '/auth/login', {
      body: 'email=a@example.invalid&password=x',
      headers: { 'content-type': 'text/plain', ...ip() },
    });
    expect(plain.statusCode).toBe(415);
    const form = await http.request('POST', '/auth/recovery', {
      body: 'email=a@example.invalid',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...ip() },
    });
    expect(form.statusCode).toBe(415);
    const foreign = await http.request('POST', '/auth/login', {
      body: { email: 'a@example.invalid', password: 'x' },
      origin: 'https://evil.example',
      headers: ip(),
    });
    expect(foreign.statusCode).toBe(403);
  });

  it('el portal público (health) sigue sin exigir autenticación', async () => {
    const response = await http.request('GET', '/health');
    expect(response.statusCode).toBe(200);
  });

  it('las rutas protegidas exigen sesión aunque se intente sin cookie', async () => {
    for (const url of ['/auth/me', '/auth/csrf', '/cms/users', '/cms/permissions', '/cms/audit']) {
      expect((await http.request('GET', url)).statusCode).toBe(401);
    }
  });
});

describe('limitación de intentos (F3-10, API-T24)', () => {
  it('5 intentos por IP cada 15 min; el sexto 429 con Retry-After; expira la ventana', async () => {
    const headers = { 'x-forwarded-for': '203.0.113.10' };
    for (let i = 0; i < 5; i += 1) {
      const r = await http.request('POST', '/auth/login', {
        body: { email: `x${String(i)}@example.invalid`, password: 'x' },
        headers,
      });
      expect(r.statusCode).toBe(401);
    }
    const limited = await http.request('POST', '/auth/login', {
      body: { email: 'y@example.invalid', password: 'x' },
      headers,
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(limited.headers['retry-after'])).toBe(900);
    t.clock.now += 900_000;
    const after = await http.request('POST', '/auth/login', {
      body: { email: 'y@example.invalid', password: 'x' },
      headers,
    });
    expect(after.statusCode).toBe(401);
  });

  it('5 intentos por cuenta aunque cambie la IP; la misma respuesta exista o no la cuenta', async () => {
    await seedUser({ email: 'real@example.invalid', role: 'EDITOR' });
    for (const email of ['real@example.invalid', 'fantasma@example.invalid']) {
      const statuses = [];
      for (let i = 0; i < 6; i += 1) {
        const r = await http.request('POST', '/auth/login', {
          body: { email, password: 'equivocada' },
          headers: ip(),
        });
        statuses.push(r.statusCode);
      }
      expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    }
    // Bloqueada la cuenta, ni la contraseña correcta entra desde otra IP hasta que expire.
    expect(
      (
        await http.request('POST', '/auth/login', {
          body: { email: 'real@example.invalid', password: PASSWORD },
          headers: ip(),
        })
      ).statusCode,
    ).toBe(429);
    t.clock.now += 900_000;
    expect(
      (
        await http.request('POST', '/auth/login', {
          body: { email: 'real@example.invalid', password: PASSWORD },
          headers: ip(),
        })
      ).statusCode,
    ).toBe(200);
  });

  it('recuperación: 5 por IP y por cuenta', async () => {
    const headers = { 'x-forwarded-for': '203.0.113.20' };
    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push(
        (
          await http.request('POST', '/auth/recovery', {
            body: { email: `r${String(i)}@example.invalid` },
            headers,
          })
        ).statusCode,
      );
    }
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429]);
  });

  it('sin proxy de confianza, X-Forwarded-For del cliente no evade el límite por IP', async () => {
    const direct = await createTestApp({ TRUST_PROXY: 'false' });
    try {
      const h = new Http(direct.app);
      const statuses = [];
      for (let i = 0; i < 6; i += 1) {
        const r = await h.request('POST', '/auth/login', {
          body: { email: `z${String(i)}@example.invalid`, password: 'x' },
          headers: { 'x-forwarded-for': `192.0.2.${String(i)}` },
        });
        statuses.push(r.statusCode);
      }
      expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    } finally {
      await direct.close();
    }
  });

  it('con un salto de confianza, se usa la IP agregada por el proxy y no la que inventa el cliente', async () => {
    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      // El cliente antepone IPs falsas; el proxy agrega siempre la real (203.0.113.30) al final.
      const r = await http.request('POST', '/auth/login', {
        body: { email: `w${String(i)}@example.invalid`, password: 'x' },
        headers: { 'x-forwarded-for': `10.9.9.${String(i)}, 203.0.113.30` },
      });
      statuses.push(r.statusCode);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });
});
