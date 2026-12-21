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

let t: TestApp;
let http: Http;
let ipCounter = 0;
const ip = () => ({ 'x-forwarded-for': `192.0.2.${String((ipCounter += 1) % 250)}` });

beforeAll(async () => {
  await ensureSeed();
  t = await createTestApp({ TRUST_PROXY: '1' });
  http = new Http(t.app);
});
afterAll(async () => {
  await t.close();
  await resetAccessData();
});

interface World {
  ownerId: string;
  adminId: string;
  admin2Id: string;
  editorId: string;
  owner: Session;
  admin: Session;
  editor: Session;
}

async function world(
  adminOverrides: [string, 'ALLOW' | 'DENY'][] = [],
  editorOverrides: [string, 'ALLOW' | 'DENY'][] = [],
): Promise<World> {
  await resetAccessData();
  t.clock.now += 3_600_000;
  const ownerId = await seedUser({ email: 'owner@example.invalid', role: 'OWNER' });
  const adminId = await seedUser({
    email: 'admin@example.invalid',
    role: 'ADMIN',
    overrides: adminOverrides,
  });
  const admin2Id = await seedUser({ email: 'admin2@example.invalid', role: 'ADMIN' });
  const editorId = await seedUser({
    email: 'editor@example.invalid',
    role: 'EDITOR',
    overrides: editorOverrides,
  });
  const login = (email: string) => http.login(email, PASSWORD, ip());
  return {
    ownerId,
    adminId,
    admin2Id,
    editorId,
    owner: await login('owner@example.invalid'),
    admin: await login('admin@example.invalid'),
    editor: await login('editor@example.invalid'),
  };
}

const put = (session: Session, id: string, body: unknown) =>
  http.request('PUT', `/cms/users/${id}/access`, { session, body });
const patch = (session: Session, id: string, body: unknown) =>
  http.request('PATCH', `/cms/users/${id}`, { session, body });
const me = (session: Session) => http.request('GET', '/auth/me', { session });

describe('cambios de acceso (F3-06, F3-07, API-T04)', () => {
  it('rechaza con 403 y sin cambios: ADMIN→ADMIN, ADMIN→OWNER, autoasignación, approve, reservadas y promoción', async () => {
    const w = await world();
    const cases: [string, Session, string, unknown][] = [
      ['ADMIN modifica a otro ADMIN', w.admin, w.admin2Id, { role: 'ADMIN', overrides: [] }],
      ['ADMIN modifica al OWNER', w.admin, w.ownerId, { role: 'EDITOR', overrides: [] }],
      ['OWNER se modifica a sí mismo', w.owner, w.ownerId, { role: 'ADMIN', overrides: [] }],
      [
        'ADMIN se autoasigna',
        w.admin,
        w.adminId,
        { role: 'ADMIN', overrides: [{ permission: 'theme.edit', effect: 'ALLOW' }] },
      ],
      [
        'ADMIN concede approve',
        w.admin,
        w.editorId,
        { role: 'EDITOR', overrides: [{ permission: 'events.approve', effect: 'ALLOW' }] },
      ],
      [
        'ADMIN concede audit.read',
        w.admin,
        w.editorId,
        { role: 'EDITOR', overrides: [{ permission: 'audit.read', effect: 'ALLOW' }] },
      ],
      ['ADMIN promueve a ADMIN', w.admin, w.editorId, { role: 'ADMIN', overrides: [] }],
      [
        'OWNER concede youtube.manage',
        w.owner,
        w.editorId,
        { role: 'EDITOR', overrides: [{ permission: 'youtube.manage', effect: 'ALLOW' }] },
      ],
      ['EDITOR sin users.manage', w.editor, w.editorId, { role: 'EDITOR', overrides: [] }],
    ];
    const before = await accessSnapshot();
    for (const [name, session, id, body] of cases) {
      const response = await put(session, id, body);
      expect([name, response.statusCode]).toEqual([name, 403]);
    }
    expect(await accessSnapshot()).toBe(before);
    for (const s of [w.owner, w.admin, w.editor]) expect((await me(s)).statusCode).toBe(200);
  });

  it('retirar un DENY como escalamiento indirecto: el ADMIN sin media.use no puede devolverlo', async () => {
    const w = await world([['media.use', 'DENY']], [['media.use', 'DENY']]);
    const before = await accessSnapshot();
    expect((await put(w.admin, w.editorId, { role: 'EDITOR', overrides: [] })).statusCode).toBe(
      403,
    );
    expect(await accessSnapshot()).toBe(before);
    // OWNER sí puede.
    const ok = await put(w.owner, w.editorId, { role: 'EDITOR', overrides: [] });
    expect(ok.statusCode).toBe(200);
    expect(ok.json<{ effectivePermissions: string[] }>().effectivePermissions).toContain(
      'media.use',
    );
  });

  it('cambio permitido: guarda el delta, actualiza updated_at, audita antes/después y revoca las sesiones del destinatario', async () => {
    const w = await world();
    const before = await withPg(
      target,
      async (c) =>
        (
          await c.query<{ updated_at: Date }>('SELECT updated_at FROM users WHERE id = $1', [
            w.editorId,
          ])
        ).rows[0]?.updated_at,
    );
    const response = await put(w.admin, w.editorId, {
      role: 'EDITOR',
      overrides: [
        { permission: 'news.publish', effect: 'ALLOW' },
        { permission: 'media.use', effect: 'DENY' },
      ],
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      user: { id: w.editorId, role: 'EDITOR', status: 'ACTIVE' },
      overrides: [
        { permission: 'media.use', effect: 'DENY' },
        { permission: 'news.publish', effect: 'ALLOW' },
      ],
      effectivePermissions: ['events.edit', 'news.edit', 'news.publish', 'sermons.edit'],
    });
    const after = await withPg(
      target,
      async (c) =>
        (
          await c.query<{ updated_at: Date }>('SELECT updated_at FROM users WHERE id = $1', [
            w.editorId,
          ])
        ).rows[0]?.updated_at,
    );
    expect(after?.getTime()).toBeGreaterThan(before?.getTime() ?? 0);
    expect((await me(w.editor)).statusCode).toBe(401);
    const audit = await withPg(
      target,
      async (c) =>
        (
          await c.query<Record<string, unknown>>(
            `SELECT actor_id, details FROM audit_logs WHERE action = 'user.access.changed'`,
          )
        ).rows,
    );
    expect(audit).toEqual([
      {
        actor_id: w.adminId,
        details: {
          before: { role: 'EDITOR', overrides: [] },
          after: { role: 'EDITOR', overrides: ['ALLOW:news.publish', 'DENY:media.use'] },
          sessionsRevoked: 1,
        },
      },
    ]);
    // El editor vuelve a entrar y ve sus nuevos permisos.
    const again = await http.login('editor@example.invalid', PASSWORD, ip());
    expect((await me(again)).json<{ permissions: string[] }>().permissions).toEqual([
      'events.edit',
      'news.edit',
      'news.publish',
      'sermons.edit',
    ]);
  });

  it('excepciones redundantes o duplicadas → 422 sin cambios; reenviar el mismo acceso no revoca sesiones', async () => {
    const w = await world();
    expect(
      (
        await put(w.owner, w.editorId, {
          role: 'EDITOR',
          overrides: [{ permission: 'news.edit', effect: 'ALLOW' }],
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await put(w.owner, w.editorId, {
          role: 'EDITOR',
          overrides: [
            { permission: 'news.publish', effect: 'ALLOW' },
            { permission: 'news.publish', effect: 'ALLOW' },
          ],
        })
      ).statusCode,
    ).toBe(422);
    expect((await put(w.owner, w.editorId, { role: 'EDITOR', overrides: [] })).statusCode).toBe(
      200,
    );
    expect((await me(w.editor)).statusCode).toBe(200);
  });

  it('OWNER asigna approve a un EDITOR y promueve a ADMIN; los permisos no lo convierten en OWNER', async () => {
    const w = await world();
    const approve = await put(w.owner, w.editorId, {
      role: 'EDITOR',
      overrides: [{ permission: 'news.approve', effect: 'ALLOW' }],
    });
    expect(approve.statusCode).toBe(200);
    const promoted = await put(w.owner, w.editorId, { role: 'ADMIN', overrides: [] });
    expect(promoted.json()).toMatchObject({ user: { role: 'ADMIN' } });
    expect((await put(w.owner, w.editorId, { role: 'OWNER', overrides: [] })).statusCode).toBe(400);
    expect(
      await count(
        `SELECT count(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'OWNER'`,
      ),
    ).toBe(1);
  });

  it('actor desautorizado durante la operación: se revalida bajo bloqueo y se rechaza sin cambios', async () => {
    const w = await world();
    const before = await accessSnapshot();
    await withPg(target, async (holder) => {
      await holder.query('BEGIN');
      await holder.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [w.adminId]);
      const pending = put(w.admin, w.editorId, {
        role: 'EDITOR',
        overrides: [{ permission: 'news.publish', effect: 'ALLOW' }],
      });
      let waiting = 0;
      for (let i = 0; i < 50 && waiting === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        waiting =
          (
            await holder.query<{ n: number }>(
              `SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()`,
            )
          ).rows[0]?.n ?? 0;
      }
      expect(waiting).toBe(1);
      await holder.query(
        `INSERT INTO user_permission_overrides (user_id, permission_id, effect, assigned_by) SELECT $1, id, 'DENY', $2 FROM permissions WHERE code = 'users.manage'`,
        [w.adminId, w.ownerId],
      );
      await holder.query('COMMIT');
      expect((await pending).statusCode).toBe(403);
    });
    const after = JSON.parse(await accessSnapshot()) as unknown[];
    const expected = JSON.parse(before) as unknown[];
    // Solo cambió la excepción que se le aplicó al ADMIN; el EDITOR quedó intacto.
    expect(after[0]).toEqual(expected[0]);
    expect(after[4]).toEqual(expected[4]);
  });

  it('cambios simultáneos sobre el mismo destinatario se serializan sin estados mezclados', async () => {
    const w = await world();
    const a = { role: 'EDITOR', overrides: [{ permission: 'news.publish', effect: 'ALLOW' }] };
    const b = {
      role: 'EDITOR',
      overrides: [
        { permission: 'events.publish', effect: 'ALLOW' },
        { permission: 'media.use', effect: 'DENY' },
      ],
    };
    const results = await Promise.all([
      put(w.owner, w.editorId, a),
      put(w.admin, w.editorId, b),
      put(w.owner, w.editorId, a),
      put(w.admin, w.editorId, b),
    ]);
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200, 200]);
    const final = await withPg(
      target,
      async (c) =>
        (
          await c.query<{ code: string; effect: string }>(
            `SELECT p.code, o.effect::text FROM user_permission_overrides o JOIN permissions p ON p.id = o.permission_id WHERE o.user_id = $1 ORDER BY p.code`,
            [w.editorId],
          )
        ).rows,
    );
    const asA = [{ code: 'news.publish', effect: 'ALLOW' }];
    const asB = [
      { code: 'events.publish', effect: 'ALLOW' },
      { code: 'media.use', effect: 'DENY' },
    ];
    expect([JSON.stringify(asA), JSON.stringify(asB)]).toContain(JSON.stringify(final));
    expect(
      await count(`SELECT count(*) FROM audit_logs WHERE action = 'user.access.changed'`),
    ).toBe(4);
  });
});

describe('estado de colaboradores (PATCH)', () => {
  it('desactivar revoca sesiones y tokens; reactivar exige contraseña existente; INVITED no se activa por PATCH', async () => {
    const w = await world();
    const disabled = await patch(w.admin, w.editorId, { status: 'DISABLED' });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json()).toMatchObject({ user: { status: 'DISABLED' } });
    expect((await me(w.editor)).statusCode).toBe(401);
    expect(
      (
        await http.request('POST', '/auth/login', {
          body: { email: 'editor@example.invalid', password: PASSWORD },
          headers: ip(),
        })
      ).statusCode,
    ).toBe(401);
    expect((await patch(w.admin, w.editorId, { status: 'ACTIVE' })).statusCode).toBe(200);
    await http.login('editor@example.invalid', PASSWORD, ip());

    const invitedId = await seedUser({
      email: 'invitado@example.invalid',
      role: 'EDITOR',
      status: 'INVITED',
      password: null,
    });
    const transition = await patch(w.owner, invitedId, { status: 'ACTIVE' });
    expect(transition.statusCode).toBe(409);
    expect(transition.json()).toMatchObject({ code: 'INVALID_TRANSITION' });
    expect((await patch(w.owner, invitedId, { status: 'DISABLED' })).statusCode).toBe(200);
    expect((await patch(w.owner, invitedId, { status: 'ACTIVE' })).statusCode).toBe(409);
    expect(
      await count(
        `SELECT count(*) FROM audit_logs WHERE action IN ('user.disabled','user.reactivated')`,
      ),
    ).toBe(3);
  });

  it('nadie desactiva al OWNER ni se desactiva a sí mismo: siempre queda un propietario activo', async () => {
    const w = await world();
    const before = await accessSnapshot();
    expect((await patch(w.admin, w.ownerId, { status: 'DISABLED' })).statusCode).toBe(403);
    expect((await patch(w.owner, w.ownerId, { status: 'DISABLED' })).statusCode).toBe(403);
    expect((await patch(w.admin, w.admin2Id, { status: 'DISABLED' })).statusCode).toBe(403);
    expect((await patch(w.admin, w.adminId, { displayName: 'Yo mismo' })).statusCode).toBe(403);
    expect(await accessSnapshot()).toBe(before);
    expect(
      await count(
        `SELECT count(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'OWNER' AND u.status = 'ACTIVE'`,
      ),
    ).toBe(1);
  });

  it('renombrar audita solo el campo, sin datos personales', async () => {
    const w = await world();
    const response = await patch(w.admin, w.editorId, { displayName: 'Nuevo nombre' });
    expect(response.json()).toMatchObject({ user: { displayName: 'Nuevo nombre' } });
    const details = await withPg(
      target,
      async (c) =>
        (
          await c.query<Record<string, unknown>>(
            `SELECT details FROM audit_logs WHERE action = 'user.updated'`,
          )
        ).rows,
    );
    expect(details).toEqual([{ details: { fields: ['displayName'] } }]);
    expect((await patch(w.admin, w.editorId, { displayName: 'x', role: 'ADMIN' })).statusCode).toBe(
      400,
    );
  });
});

describe('consultas de colaboradores y catálogo', () => {
  it('listado paginado sin hashes; ADMIN no consulta el detalle de OWNER/ADMIN; EDITOR no accede', async () => {
    const w = await world();
    const list = await http.request('GET', '/cms/users?page=1&pageSize=2', { session: w.admin });
    expect(list.statusCode).toBe(200);
    const body = list.json<{ items: Record<string, unknown>[]; pagination: unknown }>();
    expect(body.pagination).toEqual({ page: 1, pageSize: 2, total: 4 });
    expect(Object.keys(body.items[0] ?? {}).sort()).toEqual([
      'displayName',
      'email',
      'id',
      'role',
      'status',
      'updatedAt',
    ]);
    expect(list.body).not.toContain('argon2');
    expect(
      (await http.request('GET', '/cms/users?pageSize=101', { session: w.owner })).statusCode,
    ).toBe(400);
    expect((await http.request('GET', '/cms/users?extra=1', { session: w.owner })).statusCode).toBe(
      400,
    );
    expect(
      (await http.request('GET', `/cms/users/${w.ownerId}`, { session: w.admin })).statusCode,
    ).toBe(403);
    expect(
      (await http.request('GET', `/cms/users/${w.editorId}`, { session: w.admin })).statusCode,
    ).toBe(200);
    expect(
      (await http.request('GET', `/cms/users/${w.adminId}`, { session: w.owner })).statusCode,
    ).toBe(200);
    expect(
      (
        await http.request('GET', '/cms/users/00000000-0000-4000-8000-000000000000', {
          session: w.owner,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await http.request('GET', '/cms/users/no-es-uuid', { session: w.owner })).statusCode,
    ).toBe(400);
    expect((await http.request('GET', '/cms/users', { session: w.editor })).statusCode).toBe(403);
  });

  it('catálogo: 27 permisos con delegable y roles OWNER 27 / ADMIN 14 / EDITOR 4', async () => {
    const w = await world();
    const response = await http.request('GET', '/cms/permissions', { session: w.admin });
    const catalog = response.json<{
      roles: { role: string; permissions: string[] }[];
      permissions: { code: string; delegable: boolean }[];
    }>();
    expect(catalog.permissions).toHaveLength(27);
    expect(catalog.roles.map((r) => [r.role, r.permissions.length])).toEqual([
      ['OWNER', 27],
      ['ADMIN', 14],
      ['EDITOR', 4],
    ]);
    expect(
      catalog.permissions.filter((p) => p.code.endsWith('.approve')).every((p) => !p.delegable),
    ).toBe(true);
  });
});

describe('auditoría (F3-11, API-T18)', () => {
  it('solo audit.read consulta; orden descendente, filtros, paginación y sin secretos', async () => {
    const w = await world();
    for (const s of [w.admin, w.editor])
      expect((await http.request('GET', '/cms/audit', { session: s })).statusCode).toBe(403);
    await put(w.owner, w.editorId, {
      role: 'EDITOR',
      overrides: [{ permission: 'news.publish', effect: 'ALLOW' }],
    });
    await patch(w.owner, w.editorId, { displayName: 'Otro' });
    const all = await http.request('GET', '/cms/audit?pageSize=100', { session: w.owner });
    expect(all.statusCode).toBe(200);
    const body = all.json<{
      items: { action: string; occurredAt: string; origin: string }[];
      pagination: { total: number };
    }>();
    const times = body.items.map((i) => i.occurredAt);
    expect([...times].sort().reverse()).toEqual(times);
    expect(body.items.every((i) => ['USER', 'SYSTEM'].includes(i.origin))).toBe(true);
    const filtered = await http.request(
      'GET',
      `/cms/audit?action=user.access.changed&targetId=${w.editorId}&actorId=${w.ownerId}`,
      { session: w.owner },
    );
    expect(filtered.json<{ items: unknown[] }>().items).toHaveLength(1);
    const page = await http.request('GET', '/cms/audit?page=2&pageSize=1', { session: w.owner });
    expect(page.json()).toMatchObject({
      pagination: { page: 2, pageSize: 1, total: body.pagination.total },
    });
    expect(
      (await http.request('GET', '/cms/audit?from=2026-12-20T10:00:00', { session: w.owner }))
        .statusCode,
    ).toBe(400);
    expect(
      (await http.request('GET', '/cms/audit?from=2026-12-20T10:00:00Z', { session: w.owner }))
        .statusCode,
    ).toBe(200);
    // Ninguna entrada guarda contraseñas, hashes, tokens, cookies ni correos.
    const raw = await withPg(target, async (c) =>
      JSON.stringify((await c.query<Record<string, unknown>>('SELECT * FROM audit_logs')).rows),
    );
    expect(raw).not.toMatch(/argon2|example\.invalid|__Host|csrf/i);
    expect(raw).not.toContain(PASSWORD);
    expect(raw).not.toContain(w.owner.cookie.split('=')[1]);
  });

  it('no existen rutas para editar ni borrar auditoría', async () => {
    const w = await world();
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      expect(
        (await http.request(method, '/cms/audit', { session: w.owner, body: {} })).statusCode,
      ).toBe(404);
    }
  });
});
