import { sha256Hex } from '../../src/common/security/secret-token.js';
import { RecoveryService } from '../../src/modules/auth/recovery.service.js';
import { withPg } from './test-database.js';
import {
  accessSnapshot,
  count,
  createTestApp,
  ensureSeed,
  Http,
  PASSWORD,
  resetAccessData,
  seedUser,
  type Session,
  target,
  type TestApp,
} from './support/harness.js';

const NEW_PASSWORD = 'otra-clave-sintetica-2026';
let t: TestApp;
let http: Http;
let ipCounter = 0;
const ip = () => ({ 'x-forwarded-for': `198.18.0.${String((ipCounter += 1) % 250)}` });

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
  t.clock.now += 3_600_000;
});

const login = (email: string, password = PASSWORD) => http.login(email, password, ip());
const post = (url: string, body: unknown, session?: Session) =>
  http.request('POST', url, { body, ...(session ? { session } : {}), headers: ip() });

async function withFailingAudit<T>(action: string, run: () => Promise<T>): Promise<T> {
  await withPg(target, (c) =>
    c.query(`CREATE FUNCTION pruebas_falla() RETURNS trigger LANGUAGE plpgsql AS $$
             BEGIN IF NEW.action = '${action}' THEN RAISE EXCEPTION 'fallo inducido'; END IF; RETURN NEW; END $$;
             CREATE TRIGGER pruebas_falla BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION pruebas_falla();`),
  );
  try {
    return await run();
  } finally {
    await withPg(target, (c) =>
      c.query('DROP TRIGGER pruebas_falla ON audit_logs; DROP FUNCTION pruebas_falla();'),
    );
  }
}

async function ownerAndAdmin(adminOverrides: [string, 'ALLOW' | 'DENY'][] = []) {
  const ownerId = await seedUser({ email: 'owner@example.invalid', role: 'OWNER' });
  const adminId = await seedUser({
    email: 'admin@example.invalid',
    role: 'ADMIN',
    overrides: adminOverrides,
  });
  return {
    ownerId,
    adminId,
    owner: await login('owner@example.invalid'),
    admin: await login('admin@example.invalid'),
  };
}

describe('invitaciones (F3-07, RL-05)', () => {
  it('OWNER invita: 201 UserDetail INVITED, token solo en el correo (fragmento) y hash SHA-256 en la base', async () => {
    const { owner, ownerId } = await ownerAndAdmin();
    const response = await post(
      '/cms/users/invitations',
      {
        displayName: 'Editora',
        email: ' Nueva@Example.invalid ',
        role: 'EDITOR',
        overrides: [{ permission: 'news.publish', effect: 'ALLOW' }],
      },
      owner,
    );
    expect(response.statusCode).toBe(201);
    const detail = response.json<{
      user: { id: string; status: string; email: string };
      overrides: unknown[];
      effectivePermissions: string[];
    }>();
    expect(detail.user).toMatchObject({
      status: 'INVITED',
      email: 'nueva@example.invalid',
      role: 'EDITOR',
    });
    expect(detail.overrides).toEqual([{ permission: 'news.publish', effect: 'ALLOW' }]);
    expect(detail.effectivePermissions).toContain('news.publish');
    const token = t.mail.tokenFor('nueva@example.invalid');
    expect(t.mail.sent[0]?.text).toContain(`http://localhost:4200/cms/invitacion#token=${token}`);
    expect(response.body).not.toContain(token);
    const stored = await withPg(
      target,
      async (c) =>
        (
          await c.query<Record<string, unknown>>(
            `SELECT token_hash, issued_by, kind::text, extract(epoch FROM expires_at - created_at)::int AS ttl FROM access_tokens`,
          )
        ).rows,
    );
    expect(stored).toEqual([
      { token_hash: sha256Hex(token), issued_by: ownerId, kind: 'INVITATION', ttl: 172_800 },
    ]);
    expect(
      await count(
        `SELECT count(*) FROM users WHERE email = 'nueva@example.invalid' AND password_hash IS NULL`,
      ),
    ).toBe(1);
  });

  it('aceptar: activa la cuenta con la contraseña elegida, consume el token y permite iniciar sesión', async () => {
    const { owner } = await ownerAndAdmin();
    await post(
      '/cms/users/invitations',
      { displayName: 'Editora', email: 'nueva@example.invalid', role: 'EDITOR', overrides: [] },
      owner,
    );
    const token = t.mail.tokenFor('nueva@example.invalid');
    expect((await post('/auth/invitations/accept', { token, password: 'corta' })).statusCode).toBe(
      400,
    );
    const accepted = await post('/auth/invitations/accept', { token, password: NEW_PASSWORD });
    expect(accepted.statusCode).toBe(204);
    expect(await count(`SELECT count(*) FROM access_tokens WHERE consumed_at IS NOT NULL`)).toBe(1);
    const again = await post('/auth/invitations/accept', { token, password: NEW_PASSWORD });
    expect(again.statusCode).toBe(422);
    expect(again.json()).toMatchObject({ code: 'INVALID_TOKEN' });
    const me = await http.request('GET', '/auth/me', {
      session: await login('nueva@example.invalid', NEW_PASSWORD),
    });
    expect(me.json()).toMatchObject({ role: 'EDITOR' });
  });

  it('token vencido, revocado por reenvío, de otro propósito o inventado → 422; el reenvío invalida el anterior', async () => {
    const { owner } = await ownerAndAdmin();
    const created = await post(
      '/cms/users/invitations',
      { displayName: 'E', email: 'e@example.invalid', role: 'EDITOR', overrides: [] },
      owner,
    );
    const userId = created.json<{ user: { id: string } }>().user.id;
    const first = t.mail.tokenFor('e@example.invalid');
    expect((await post(`/cms/users/${userId}/invitations`, undefined, owner)).statusCode).toBe(202);
    const second = t.mail.tokenFor('e@example.invalid');
    expect(second).not.toBe(first);
    expect(await count(`SELECT count(*) FROM access_tokens WHERE revoked_at IS NOT NULL`)).toBe(1);
    expect(
      (await post('/auth/invitations/accept', { token: first, password: NEW_PASSWORD })).statusCode,
    ).toBe(422);
    expect(
      (await post('/auth/invitations/accept', { token: 'x'.repeat(43), password: NEW_PASSWORD }))
        .statusCode,
    ).toBe(422);
    // Un token de recuperación no sirve como invitación.
    await seedUser({ email: 'activo@example.invalid', role: 'EDITOR' });
    await post('/auth/recovery', { email: 'activo@example.invalid' });
    await t.app.get(RecoveryService).settled();
    expect(
      (
        await post('/auth/invitations/accept', {
          token: t.mail.tokenFor('activo@example.invalid'),
          password: NEW_PASSWORD,
        })
      ).statusCode,
    ).toBe(422);
    // Vencido.
    await withPg(target, (c) =>
      c.query(
        `UPDATE access_tokens SET created_at = now() - interval '49 hours', expires_at = now() - interval '1 hour' WHERE kind = 'INVITATION' AND revoked_at IS NULL`,
      ),
    );
    expect(
      (await post('/auth/invitations/accept', { token: second, password: NEW_PASSWORD }))
        .statusCode,
    ).toBe(422);
    expect(
      await count(
        `SELECT count(*) FROM users WHERE email = 'e@example.invalid' AND status = 'INVITED'`,
      ),
    ).toBe(1);
  });

  it('consumo simultáneo del mismo token: solo una solicitud activa la cuenta', async () => {
    const { owner } = await ownerAndAdmin();
    await post(
      '/cms/users/invitations',
      { displayName: 'E', email: 'e@example.invalid', role: 'EDITOR', overrides: [] },
      owner,
    );
    const token = t.mail.tokenFor('e@example.invalid');
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        post('/auth/invitations/accept', { token, password: `${NEW_PASSWORD}-${String(i)}` }),
      ),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([204, 422, 422, 422, 422]);
    expect(
      await count(`SELECT count(*) FROM audit_logs WHERE action = 'user.invitation.accepted'`),
    ).toBe(1);
  });

  it('emisor que perdió su autoridad (DENY users.manage o desactivado): la aceptación se rechaza y el token queda anulado', async () => {
    for (const change of [
      `INSERT INTO user_permission_overrides (user_id, permission_id, effect, assigned_by) SELECT u.id, p.id, 'DENY', u.id FROM users u, permissions p WHERE u.email = 'admin@example.invalid' AND p.code = 'users.manage'`,
      `UPDATE users SET status = 'DISABLED' WHERE email = 'admin@example.invalid'`,
      // Retirarle al ADMIN una capacidad que el destinatario recibiría.
      `INSERT INTO user_permission_overrides (user_id, permission_id, effect, assigned_by) SELECT u.id, p.id, 'DENY', u.id FROM users u, permissions p WHERE u.email = 'admin@example.invalid' AND p.code = 'media.use'`,
    ]) {
      await resetAccessData();
      const { admin } = await ownerAndAdmin();
      expect(
        (
          await post(
            '/cms/users/invitations',
            { displayName: 'E', email: 'e@example.invalid', role: 'EDITOR', overrides: [] },
            admin,
          )
        ).statusCode,
      ).toBe(201);
      await withPg(target, (c) => c.query(change));
      const response = await post('/auth/invitations/accept', {
        token: t.mail.tokenFor('e@example.invalid'),
        password: NEW_PASSWORD,
      });
      expect(response.statusCode).toBe(422);
      expect(
        await count(
          `SELECT count(*) FROM users WHERE email = 'e@example.invalid' AND status = 'INVITED' AND password_hash IS NULL`,
        ),
      ).toBe(1);
      expect(await count(`SELECT count(*) FROM access_tokens WHERE revoked_at IS NOT NULL`)).toBe(
        1,
      );
    }
  });

  it('fallo del proveedor de correo: 503, el usuario queda INVITED, el token del intento se anula y el reenvío funciona', async () => {
    const { owner } = await ownerAndAdmin();
    t.mail.failNext = 1;
    const response = await post(
      '/cms/users/invitations',
      { displayName: 'E', email: 'e@example.invalid', role: 'EDITOR', overrides: [] },
      owner,
    );
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ code: 'EXTERNAL_SERVICE_UNAVAILABLE' });
    expect(
      await count(
        `SELECT count(*) FROM access_tokens WHERE revoked_at IS NOT NULL AND consumed_at IS NULL`,
      ),
    ).toBe(1);
    expect(
      await count(
        `SELECT count(*) FROM audit_logs WHERE action = 'user.invitation.delivery_failed'`,
      ),
    ).toBe(1);
    const userId = await withPg(
      target,
      async (c) =>
        (await c.query<{ id: string }>(`SELECT id FROM users WHERE email = 'e@example.invalid'`))
          .rows[0]?.id ?? '',
    );
    t.mail.failNext = 1;
    expect((await post(`/cms/users/${userId}/invitations`, undefined, owner)).statusCode).toBe(503);
    expect((await post(`/cms/users/${userId}/invitations`, undefined, owner)).statusCode).toBe(202);
    expect(
      (
        await post('/auth/invitations/accept', {
          token: t.mail.tokenFor('e@example.invalid'),
          password: NEW_PASSWORD,
        })
      ).statusCode,
    ).toBe(204);
  });

  it('rollback: si falla la auditoría de la aceptación, ni se activa la cuenta ni se consume el token', async () => {
    const { owner } = await ownerAndAdmin();
    await post(
      '/cms/users/invitations',
      { displayName: 'E', email: 'e@example.invalid', role: 'EDITOR', overrides: [] },
      owner,
    );
    const token = t.mail.tokenFor('e@example.invalid');
    const failed = await withFailingAudit('user.invitation.accepted', () =>
      post('/auth/invitations/accept', { token, password: NEW_PASSWORD }),
    );
    expect(failed.statusCode).toBe(500);
    expect(
      await count(
        `SELECT count(*) FROM users WHERE email = 'e@example.invalid' AND status = 'INVITED' AND password_hash IS NULL`,
      ),
    ).toBe(1);
    expect(
      await count(
        `SELECT count(*) FROM access_tokens WHERE consumed_at IS NULL AND revoked_at IS NULL`,
      ),
    ).toBe(1);
    expect(
      (await post('/auth/invitations/accept', { token, password: NEW_PASSWORD })).statusCode,
    ).toBe(204);
  });

  it('reglas de alcance al invitar (RL-04/RL-05) y unicidad del correo', async () => {
    const { owner, admin } = await ownerAndAdmin();
    const base = { displayName: 'E', role: 'EDITOR', overrides: [] as unknown[] };
    const cases: [Session, Record<string, unknown>, number][] = [
      [admin, { ...base, email: 'a1@example.invalid', role: 'ADMIN' }, 403],
      [
        admin,
        {
          ...base,
          email: 'a2@example.invalid',
          overrides: [{ permission: 'news.approve', effect: 'ALLOW' }],
        },
        403,
      ],
      [
        admin,
        {
          ...base,
          email: 'a3@example.invalid',
          overrides: [{ permission: 'theme.edit', effect: 'ALLOW' }],
        },
        403,
      ],
      [
        owner,
        {
          ...base,
          email: 'a4@example.invalid',
          overrides: [{ permission: 'users.manage', effect: 'ALLOW' }],
        },
        403,
      ],
      [owner, { ...base, email: 'a5@example.invalid', role: 'OWNER' }, 400],
      [
        owner,
        {
          ...base,
          email: 'a6@example.invalid',
          overrides: [{ permission: 'news.edit', effect: 'ALLOW' }],
        },
        422,
      ],
      [
        owner,
        {
          ...base,
          email: 'a7@example.invalid',
          overrides: [{ permission: 'no.existe', effect: 'ALLOW' }],
        },
        400,
      ],
      [owner, { ...base, email: 'admin@example.invalid' }, 409],
    ];
    const before = await accessSnapshot();
    for (const [session, body, status] of cases) {
      expect([
        body['email'],
        (await post('/cms/users/invitations', body, session)).statusCode,
      ]).toEqual([body['email'], status]);
    }
    expect(await accessSnapshot()).toBe(before);
    expect(t.mail.sent).toHaveLength(0);
    expect(
      (
        await post(
          '/cms/users/invitations',
          {
            ...base,
            email: 'ok1@example.invalid',
            overrides: [{ permission: 'news.publish', effect: 'ALLOW' }],
          },
          admin,
        )
      ).statusCode,
    ).toBe(201);
    expect(
      (
        await post(
          '/cms/users/invitations',
          {
            ...base,
            email: 'ok2@example.invalid',
            role: 'ADMIN',
            overrides: [{ permission: 'theme.approve', effect: 'ALLOW' }],
          },
          owner,
        )
      ).statusCode,
    ).toBe(201);
  });
});

describe('recuperación de contraseña (F3-08, API-T03)', () => {
  it('202 indistinguible para cuenta activa, inexistente, invitada, desactivada o con el correo caído', async () => {
    await seedUser({ email: 'activo@example.invalid', role: 'EDITOR' });
    await seedUser({
      email: 'invitado@example.invalid',
      role: 'EDITOR',
      status: 'INVITED',
      password: null,
    });
    await seedUser({ email: 'desactivado@example.invalid', role: 'EDITOR', status: 'DISABLED' });
    const bodies = new Set<string>();
    for (const email of [
      'activo@example.invalid',
      'nadie@example.invalid',
      'invitado@example.invalid',
      'desactivado@example.invalid',
    ]) {
      const r = await post('/auth/recovery', { email });
      expect(r.statusCode).toBe(202);
      expect(r.headers['cache-control']).toBe('no-store');
      bodies.add(r.body);
    }
    await t.app.get(RecoveryService).settled();
    t.mail.failNext = 1;
    const failing = await post('/auth/recovery', { email: 'activo@example.invalid' });
    bodies.add(failing.body);
    expect(failing.statusCode).toBe(202);
    expect(bodies).toEqual(new Set(['']));
    await t.app.get(RecoveryService).settled();
    expect(t.mail.sent.map((m) => m.to)).toEqual(['activo@example.invalid']);
    // El primer token quedó revocado por el segundo; el del envío fallido, anulado.
    expect(
      await count(
        `SELECT count(*) FROM access_tokens WHERE kind = 'RECOVERY' AND revoked_at IS NULL`,
      ),
    ).toBe(0);
    expect(await count(`SELECT count(*) FROM access_tokens`)).toBe(2);
  });

  it('completar: cambia el hash, consume el token, revoca todas las sesiones; el token no se reutiliza', async () => {
    const id = await seedUser({ email: 'activo@example.invalid', role: 'EDITOR' });
    const s1 = await login('activo@example.invalid');
    const s2 = await login('activo@example.invalid');
    await post('/auth/recovery', { email: 'activo@example.invalid' });
    await t.app.get(RecoveryService).settled();
    const token = t.mail.tokenFor('activo@example.invalid');
    expect(t.mail.sent[0]?.text).toContain(`/cms/recuperar/nueva#token=${token}`);
    const done = await post('/auth/recovery/complete', { token, password: NEW_PASSWORD });
    expect(done.statusCode).toBe(204);
    for (const s of [s1, s2])
      expect((await http.request('GET', '/auth/me', { session: s })).statusCode).toBe(401);
    expect(
      (
        await http.request('POST', '/auth/login', {
          body: { email: 'activo@example.invalid', password: PASSWORD },
          headers: ip(),
        })
      ).statusCode,
    ).toBe(401);
    await login('activo@example.invalid', NEW_PASSWORD);
    expect(
      (await post('/auth/recovery/complete', { token, password: `${NEW_PASSWORD}x` })).statusCode,
    ).toBe(422);
    expect(
      await count(
        `SELECT count(*) FROM audit_logs WHERE action = 'auth.recovery.completed' AND actor_id = $1`,
        [id],
      ),
    ).toBe(1);
    expect(await count(`SELECT count(*) FROM users WHERE status = 'ACTIVE'`)).toBe(1);
  });

  it('no habilita una cuenta desactivada después de emitir el token ni sirve vencido', async () => {
    const id = await seedUser({ email: 'activo@example.invalid', role: 'EDITOR' });
    await post('/auth/recovery', { email: 'activo@example.invalid' });
    await t.app.get(RecoveryService).settled();
    const token = t.mail.tokenFor('activo@example.invalid');
    await withPg(target, (c) =>
      c.query(`UPDATE users SET status = 'DISABLED' WHERE id = $1`, [id]),
    );
    expect(
      (await post('/auth/recovery/complete', { token, password: NEW_PASSWORD })).statusCode,
    ).toBe(422);
    expect(await count(`SELECT count(*) FROM users WHERE status = 'DISABLED'`)).toBe(1);

    await withPg(target, (c) => c.query(`UPDATE users SET status = 'ACTIVE' WHERE id = $1`, [id]));
    await post('/auth/recovery', { email: 'activo@example.invalid' });
    await t.app.get(RecoveryService).settled();
    const fresh = t.mail.tokenFor('activo@example.invalid');
    await withPg(target, (c) =>
      c.query(
        `UPDATE access_tokens SET created_at = now() - interval '31 minutes', expires_at = now() - interval '1 minute' WHERE revoked_at IS NULL AND consumed_at IS NULL`,
      ),
    );
    expect(
      (await post('/auth/recovery/complete', { token: fresh, password: NEW_PASSWORD })).statusCode,
    ).toBe(422);
  });

  it('consumo simultáneo: un solo restablecimiento', async () => {
    await seedUser({ email: 'activo@example.invalid', role: 'EDITOR' });
    await post('/auth/recovery', { email: 'activo@example.invalid' });
    await t.app.get(RecoveryService).settled();
    const token = t.mail.tokenFor('activo@example.invalid');
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        post('/auth/recovery/complete', { token, password: `${NEW_PASSWORD}${String(i)}` }),
      ),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([204, 422, 422, 422]);
  });

  it('rollback: si falla la auditoría, la contraseña y las sesiones quedan intactas y el token sigue disponible', async () => {
    await seedUser({ email: 'activo@example.invalid', role: 'EDITOR' });
    const session = await login('activo@example.invalid');
    await post('/auth/recovery', { email: 'activo@example.invalid' });
    await t.app.get(RecoveryService).settled();
    const token = t.mail.tokenFor('activo@example.invalid');
    const before = await accessSnapshot();
    const failed = await withFailingAudit('auth.recovery.completed', () =>
      post('/auth/recovery/complete', { token, password: NEW_PASSWORD }),
    );
    expect(failed.statusCode).toBe(500);
    expect(await accessSnapshot()).toBe(before);
    expect((await http.request('GET', '/auth/me', { session })).statusCode).toBe(200);
  });
});

describe('cambio de contraseña autenticado (F3-08, API-T23)', () => {
  it('verifica la actual, exige una nueva distinta, revoca todas las sesiones (incluida la actual) y borra la cookie', async () => {
    await seedUser({ email: 'activo@example.invalid', role: 'EDITOR' });
    const current = await login('activo@example.invalid');
    const other = await login('activo@example.invalid');
    const before = await accessSnapshot();
    const wrong = await post(
      '/auth/password',
      { currentPassword: 'no-es-la-actual', newPassword: NEW_PASSWORD },
      current,
    );
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json()).toMatchObject({ fieldErrors: [{ field: 'currentPassword' }] });
    expect(
      (await post('/auth/password', { currentPassword: PASSWORD, newPassword: PASSWORD }, current))
        .statusCode,
    ).toBe(422);
    expect(
      (await post('/auth/password', { currentPassword: PASSWORD, newPassword: 'corta' }, current))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await http.request('POST', '/auth/password', {
          session: current,
          csrf: null,
          body: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
        })
      ).statusCode,
    ).toBe(403);
    expect(await accessSnapshot()).toBe(before);

    const ok = await post(
      '/auth/password',
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      current,
    );
    expect(ok.statusCode).toBe(204);
    expect(String(ok.headers['set-cookie'])).toContain('Max-Age=0');
    for (const s of [current, other])
      expect((await http.request('GET', '/auth/me', { session: s })).statusCode).toBe(401);
    await login('activo@example.invalid', NEW_PASSWORD);
  });

  it('dos cambios simultáneos con la misma sesión: solo uno se aplica', async () => {
    await seedUser({ email: 'activo@example.invalid', role: 'EDITOR' });
    const session = await login('activo@example.invalid');
    const results = await Promise.all([
      post(
        '/auth/password',
        { currentPassword: PASSWORD, newPassword: `${NEW_PASSWORD}-a` },
        session,
      ),
      post(
        '/auth/password',
        { currentPassword: PASSWORD, newPassword: `${NEW_PASSWORD}-b` },
        session,
      ),
    ]);
    const statuses = results.map((r) => r.statusCode).sort();
    expect(statuses[0]).toBe(204);
    expect([401, 422]).toContain(statuses[1]);
    expect(
      await count(`SELECT count(*) FROM audit_logs WHERE action = 'auth.password.changed'`),
    ).toBe(1);
  });

  it('rollback: si falla la auditoría, el hash y las sesiones no cambian', async () => {
    await seedUser({ email: 'activo@example.invalid', role: 'EDITOR' });
    const session = await login('activo@example.invalid');
    const before = await accessSnapshot();
    const failed = await withFailingAudit('auth.password.changed', () =>
      post('/auth/password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, session),
    );
    expect(failed.statusCode).toBe(500);
    expect(await accessSnapshot()).toBe(before);
    expect((await http.request('GET', '/auth/me', { session })).statusCode).toBe(200);
  });
});
