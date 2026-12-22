import type { Client } from 'pg';
import { AccessRepository } from '../../src/modules/authorization/access-repository.js';
import { RecoveryService } from '../../src/modules/auth/recovery.service.js';
import { withPg } from './test-database.js';
import {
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

/**
 * Regresiones de la auditoría independiente de la Fase 03:
 * - F03-H01: cambiar la contraseña invalida los enlaces de recuperación previos.
 * - F03-H02: la sesión, la cuenta y los permisos del actor se revalidan dentro
 *   de la transacción; si la revocación gana antes de esa frontera, la
 *   operación se rechaza sin efectos.
 */
const NEW_PASSWORD = 'nueva-clave-sintetica-2026';
let t: TestApp;
let http: Http;
let ipCounter = 0;
const ip = () => ({ 'x-forwarded-for': `198.19.0.${String((ipCounter += 1) % 250)}` });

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
const send = (
  method: 'POST' | 'PUT' | 'PATCH' | 'GET',
  url: string,
  body?: unknown,
  session?: Session,
) =>
  http.request(method, url, {
    ...(body !== undefined ? { body } : {}),
    ...(session ? { session } : {}),
    headers: ip(),
  });
const loginStatus = async (email: string, password: string) =>
  (await send('POST', '/auth/login', { email, password })).statusCode;

async function recoveryToken(email: string): Promise<string> {
  expect((await send('POST', '/auth/recovery', { email })).statusCode).toBe(202);
  await t.app.get(RecoveryService).settled();
  return t.mail.tokenFor(email);
}

const complete = (token: string, password: string) =>
  send('POST', '/auth/recovery/complete', { token, password });

async function lockWaiters(c: Client): Promise<number> {
  // Dentro de una transacción PostgreSQL congela las estadísticas: hay que descartarlas.
  await c.query('SELECT pg_stat_clear_snapshot()');
  const { rows } = await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM pg_stat_activity
     WHERE wait_event_type = 'Lock' AND datname = current_database()`,
  );
  return rows[0]?.n ?? 0;
}

async function untilWaiters(c: Client, n: number): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if ((await lockWaiters(c)) >= n) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error(`No hubo ${String(n)} transacciones esperando un bloqueo`);
}

/** Falla la auditoría indicada con un disparador temporal (prueba de reversión). */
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

/** Ralentiza la auditoría indicada: la operación queda dentro de su transacción, con sus bloqueos. */
async function withSlowAudit<T>(action: string, run: () => Promise<T>): Promise<T> {
  await withPg(target, (c) =>
    c.query(`CREATE FUNCTION pruebas_lenta() RETURNS trigger LANGUAGE plpgsql AS $$
             BEGIN IF NEW.action = '${action}' THEN PERFORM pg_sleep(1); END IF; RETURN NEW; END $$;
             CREATE TRIGGER pruebas_lenta BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION pruebas_lenta();`),
  );
  try {
    return await run();
  } finally {
    await withPg(target, (c) =>
      c.query('DROP TRIGGER pruebas_lenta ON audit_logs; DROP FUNCTION pruebas_lenta();'),
    );
  }
}

const audits = (action: string) =>
  count(`SELECT count(*) FROM audit_logs WHERE action = $1`, [action]);

describe('F03-H01: el cambio de contraseña invalida los enlaces de recuperación', () => {
  beforeEach(async () => {
    await seedUser({ email: 'editor@example.invalid', role: 'EDITOR' });
  });

  it('un enlace emitido antes del cambio responde 422; una solicitud nueva funciona', async () => {
    const before = await recoveryToken('editor@example.invalid');
    const session = await login('editor@example.invalid');
    const changed = await send(
      'POST',
      '/auth/password',
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      session,
    );
    expect(changed.statusCode).toBe(204);
    expect((await send('GET', '/auth/me', undefined, session)).statusCode).toBe(401);

    const reused = await complete(before, 'tercera-clave-sintetica-2026');
    expect(reused.statusCode).toBe(422);
    expect(reused.json<{ code: string }>().code).toBe('INVALID_TOKEN');
    expect(await loginStatus('editor@example.invalid', 'tercera-clave-sintetica-2026')).toBe(401);
    expect(await loginStatus('editor@example.invalid', NEW_PASSWORD)).toBe(200);

    const audit = await withPg(target, async (c) => {
      const { rows } = await c.query<{ details: unknown }>(
        `SELECT details FROM audit_logs WHERE action = 'auth.password.changed'`,
      );
      return rows[0]?.details;
    });
    expect(audit).toEqual({ sessionsRevoked: 1, recoveryLinksRevoked: 1 });

    const fresh = await recoveryToken('editor@example.invalid');
    expect(fresh).not.toBe(before);
    expect((await complete(fresh, 'tercera-clave-sintetica-2026')).statusCode).toBe(204);
    expect(await loginStatus('editor@example.invalid', 'tercera-clave-sintetica-2026')).toBe(200);
  });

  it('completar una recuperación invalida los demás enlaces pendientes', async () => {
    const first = await recoveryToken('editor@example.invalid');
    const second = await recoveryToken('editor@example.invalid');
    expect((await complete(second, 'clave-desde-el-segundo-2026')).statusCode).toBe(204);
    expect((await complete(first, 'clave-desde-el-primero-2026')).statusCode).toBe(422);
    expect(await loginStatus('editor@example.invalid', 'clave-desde-el-segundo-2026')).toBe(200);
    expect(
      await count(
        `SELECT count(*) FROM access_tokens WHERE kind = 'RECOVERY' AND consumed_at IS NULL AND revoked_at IS NULL`,
      ),
    ).toBe(0);
  });

  it('rollback: si falla la auditoría del cambio, ni la contraseña ni el enlace cambian', async () => {
    const before = await recoveryToken('editor@example.invalid');
    const session = await login('editor@example.invalid');
    const failed = await withFailingAudit('auth.password.changed', () =>
      send(
        'POST',
        '/auth/password',
        { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
        session,
      ),
    );
    expect(failed.statusCode).toBe(500);
    expect((await send('GET', '/auth/me', undefined, session)).statusCode).toBe(200);
    expect(
      await count(
        `SELECT count(*) FROM access_tokens WHERE kind = 'RECOVERY' AND revoked_at IS NULL AND consumed_at IS NULL`,
      ),
    ).toBe(1);
    expect((await complete(before, 'clave-tras-el-fallo-2026')).statusCode).toBe(204);
  });

  it('cambio y recuperación simultáneos con un enlace previo: exactamente uno se aplica', async () => {
    const before = await recoveryToken('editor@example.invalid');
    const session = await login('editor@example.invalid');
    const [changed, recovered] = await Promise.all([
      send(
        'POST',
        '/auth/password',
        { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
        session,
      ),
      complete(before, 'clave-por-recuperacion-2026'),
    ]);
    // Gana el cambio (el enlace queda revocado: 422) o gana la recuperación
    // (la sesión que pedía el cambio queda revocada: 401, o 422 si el guard o la
    // verificación de la contraseña actual ya ven el estado nuevo).
    const changeWon = changed.statusCode === 204;
    if (changeWon) expect(recovered.statusCode).toBe(422);
    else {
      expect(recovered.statusCode).toBe(204);
      expect([401, 422]).toContain(changed.statusCode);
    }
    const viaChange = await loginStatus('editor@example.invalid', NEW_PASSWORD);
    const viaRecovery = await loginStatus('editor@example.invalid', 'clave-por-recuperacion-2026');
    expect([viaChange, viaRecovery]).toEqual(changeWon ? [200, 401] : [401, 200]);
  });

  it('emisión pendiente y cambio en cola sobre la misma cuenta: el enlace emitido antes queda revocado', async () => {
    const userId = await withPg(target, async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `SELECT id FROM users WHERE email = 'editor@example.invalid'`,
      );
      return rows[0]?.id ?? '';
    });
    const session = await login('editor@example.invalid');
    let change: Promise<{ statusCode: number }> | undefined;
    await withPg(target, async (holder) => {
      await holder.query('BEGIN');
      await holder.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
      // Primero queda en cola la emisión del enlace, luego el cambio de contraseña.
      expect(
        (await send('POST', '/auth/recovery', { email: 'editor@example.invalid' })).statusCode,
      ).toBe(202);
      await untilWaiters(holder, 1);
      change = send(
        'POST',
        '/auth/password',
        { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
        session,
      );
      await untilWaiters(holder, 2);
      await holder.query('COMMIT');
    });
    expect((await change)?.statusCode).toBe(204);
    await t.app.get(RecoveryService).settled();
    const issued = t.mail.tokenFor('editor@example.invalid');
    expect((await complete(issued, 'clave-por-recuperacion-2026')).statusCode).toBe(422);
    expect(await loginStatus('editor@example.invalid', NEW_PASSWORD)).toBe(200);
  });
});

describe('F03-H02: revalidación transaccional de la sesión del actor', () => {
  interface World {
    ownerId: string;
    adminId: string;
    editorId: string;
    owner: Session;
    admin: Session;
  }

  async function world(): Promise<World> {
    const ownerId = await seedUser({ email: 'owner@example.invalid', role: 'OWNER' });
    const adminId = await seedUser({ email: 'admin@example.invalid', role: 'ADMIN' });
    const editorId = await seedUser({ email: 'editor@example.invalid', role: 'EDITOR' });
    return {
      ownerId,
      adminId,
      editorId,
      owner: await login('owner@example.invalid'),
      admin: await login('admin@example.invalid'),
    };
  }

  /** Datos que una operación rechazada no debe tocar (excluye sesiones: la revocación sí cambia). */
  async function effects(): Promise<string> {
    return withPg(target, async (c) => {
      const parts: unknown[] = [];
      for (const sql of [
        'SELECT id, role_id, email, display_name, password_hash, status::text, updated_at FROM users ORDER BY id',
        'SELECT user_id, permission_id, effect::text FROM user_permission_overrides ORDER BY 1, 2',
        'SELECT id, kind::text, consumed_at, revoked_at FROM access_tokens ORDER BY id',
      ]) {
        parts.push((await c.query(sql)).rows);
      }
      return JSON.stringify(parts);
    });
  }

  /**
   * Barrera justo antes de la frontera transaccional: la operación ya pasó los
   * guards y abrió su transacción, pero aún no bloqueó ninguna fila. Mientras
   * está detenida se ejecuta la revocación; después continúa.
   */
  async function raceRevocation(
    operation: () => Promise<{ statusCode: number; body: string }>,
    revoke: (other: Client) => Promise<void>,
  ) {
    const access = t.app.get(AccessRepository);
    const lockUsers = access.lockUsers.bind(access);
    let reached!: () => void;
    let release!: () => void;
    const atBarrier = new Promise<void>((resolve) => (reached = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    const spy = vi.spyOn(access, 'lockUsers').mockImplementationOnce(async (tx, ids) => {
      reached();
      await released;
      await lockUsers(tx, ids);
    });
    try {
      const pending = operation().then((response) => response);
      const early = await Promise.race([atBarrier, pending]);
      if (early)
        throw new Error(`No llegó a la barrera: ${String(early.statusCode)} ${early.body}`);
      await withPg(target, revoke);
      release();
      return await pending;
    } finally {
      release();
      spy.mockRestore();
    }
  }

  /** Cierre de sesión real por HTTP mientras la operación espera. */
  const logoutOf = (session: Session) => async () => {
    expect((await send('POST', '/auth/logout', undefined, session)).statusCode).toBe(204);
    expect((await send('GET', '/auth/me', undefined, session)).statusCode).toBe(401);
  };

  /** Revocación como la de una recuperación o un cambio de acceso: bloquea al usuario y revoca. */
  const revokeAllSessionsOf = (userId: string) => async (other: Client) => {
    await other.query(
      'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
      [userId],
    );
  };

  it('invitar: el logout gana antes de la frontera → 401 sin usuario, token, correo ni auditoría', async () => {
    const w = await world();
    const before = await effects();
    const response = await raceRevocation(
      () =>
        send(
          'POST',
          '/cms/users/invitations',
          { displayName: 'Nuevo', email: 'nuevo@example.invalid', role: 'ADMIN', overrides: [] },
          w.owner,
        ),
      logoutOf(w.owner),
    );
    expect(response.statusCode).toBe(401);
    expect(await effects()).toBe(before);
    expect(t.mail.sent).toHaveLength(0);
    expect(await audits('user.invited')).toBe(0);
  });

  it('reenviar invitación: la sesión revocada gana → 401 sin token nuevo ni correo', async () => {
    const w = await world();
    const invited = await send(
      'POST',
      '/cms/users/invitations',
      { displayName: 'Invitado', email: 'invitado@example.invalid', role: 'EDITOR', overrides: [] },
      w.owner,
    );
    expect(invited.statusCode).toBe(201);
    const invitedId = invited.json<{ user: { id: string } }>().user.id;
    t.mail.sent.length = 0;
    const before = await effects();
    const response = await raceRevocation(
      () => send('POST', `/cms/users/${invitedId}/invitations`, undefined, w.owner),
      logoutOf(w.owner),
    );
    expect(response.statusCode).toBe(401);
    expect(await effects()).toBe(before);
    expect(t.mail.sent).toHaveLength(0);
    expect(await audits('user.invitation.resent')).toBe(0);
  });

  it('modificar colaborador (PATCH): la recuperación del actor gana → 401 sin cambios', async () => {
    const w = await world();
    const before = await effects();
    const response = await raceRevocation(
      () => send('PATCH', `/cms/users/${w.editorId}`, { status: 'DISABLED' }, w.admin),
      revokeAllSessionsOf(w.adminId),
    );
    expect(response.statusCode).toBe(401);
    expect(await effects()).toBe(before);
    expect(await audits('user.disabled')).toBe(0);
  });

  it('cambiar permisos (PUT access): el logout gana → 401 sin cambios', async () => {
    const w = await world();
    const before = await effects();
    const response = await raceRevocation(
      () =>
        send(
          'PUT',
          `/cms/users/${w.editorId}/access`,
          { role: 'EDITOR', overrides: [{ permission: 'news.publish', effect: 'ALLOW' }] },
          w.admin,
        ),
      logoutOf(w.admin),
    );
    expect(response.statusCode).toBe(401);
    expect(await effects()).toBe(before);
    expect(await audits('user.access.changed')).toBe(0);
  });

  it('cambiar permisos: el actor desactivado mientras espera → 401 sin cambios', async () => {
    const w = await world();
    const before = await effects();
    const response = await raceRevocation(
      () =>
        send(
          'PUT',
          `/cms/users/${w.editorId}/access`,
          { role: 'EDITOR', overrides: [{ permission: 'news.publish', effect: 'ALLOW' }] },
          w.admin,
        ),
      async (other) => {
        await other.query(`UPDATE users SET status = 'DISABLED' WHERE id = $1`, [w.adminId]);
        await revokeAllSessionsOf(w.adminId)(other);
      },
    );
    expect(response.statusCode).toBe(401);
    const after = JSON.parse(await effects()) as unknown[][];
    const expected = JSON.parse(before) as unknown[][];
    expect(after[1]).toEqual(expected[1]);
    expect(await audits('user.access.changed')).toBe(0);
  });

  it('cambiar la contraseña propia: el logout gana → 401 y la contraseña no cambia', async () => {
    const w = await world();
    const before = await effects();
    const response = await raceRevocation(
      () =>
        send(
          'POST',
          '/auth/password',
          { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
          w.admin,
        ),
      logoutOf(w.admin),
    );
    expect(response.statusCode).toBe(401);
    expect(await effects()).toBe(before);
    expect(await loginStatus('admin@example.invalid', PASSWORD)).toBe(200);
    expect(await audits('auth.password.changed')).toBe(0);
  });

  it('si la operación cruza primero la frontera, el logout espera y se aplica después (serializado)', async () => {
    const w = await world();
    await withSlowAudit('user.invited', async () => {
      const invite = send(
        'POST',
        '/cms/users/invitations',
        { displayName: 'Nuevo', email: 'nuevo@example.invalid', role: 'EDITOR', overrides: [] },
        w.owner,
      );
      await withPg(target, async (observer) => {
        for (let i = 0; i < 100; i += 1) {
          const { rows } = await observer.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database()`,
          );
          if ((rows[0]?.n ?? 0) > 0) break;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        const logout = send('POST', '/auth/logout', undefined, w.owner);
        await untilWaiters(observer, 1);
        expect((await invite).statusCode).toBe(201);
        expect((await logout).statusCode).toBe(204);
      });
    });
    expect((await send('GET', '/auth/me', undefined, w.owner)).statusCode).toBe(401);
    expect(await audits('user.invited')).toBe(1);
    expect(t.mail.sent).toHaveLength(1);
  });

  it('logout con la operación ya dentro de la frontera: espera al usuario, sin interbloqueo', async () => {
    const w = await world();
    const access = t.app.get(AccessRepository);
    const lockUsers = access.lockUsers.bind(access);
    let locked!: () => void;
    let release!: () => void;
    const holding = new Promise<void>((resolve) => (locked = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    // La operación se detiene con el usuario bloqueado y antes de bloquear la sesión.
    const spy = vi.spyOn(access, 'lockUsers').mockImplementationOnce(async (tx, ids) => {
      await lockUsers(tx, ids);
      locked();
      await released;
    });
    try {
      const invite = send(
        'POST',
        '/cms/users/invitations',
        { displayName: 'Nuevo', email: 'nuevo@example.invalid', role: 'EDITOR', overrides: [] },
        w.owner,
      ).then((response) => response);
      await holding;
      const logout = send('POST', '/auth/logout', undefined, w.owner).then((response) => response);
      await withPg(target, (observer) => untilWaiters(observer, 1));
      release();
      expect([(await invite).statusCode, (await logout).statusCode]).toEqual([201, 204]);
    } finally {
      release();
      spy.mockRestore();
    }
  });

  it('operaciones cruzadas simultáneas sobre actores y destinatarios: sin interbloqueos ni 500', async () => {
    const w = await world();
    const editor = await login('editor@example.invalid');
    const responses = await Promise.all([
      send(
        'PUT',
        `/cms/users/${w.editorId}/access`,
        { role: 'EDITOR', overrides: [{ permission: 'news.publish', effect: 'ALLOW' }] },
        w.admin,
      ),
      send('PATCH', `/cms/users/${w.adminId}`, { displayName: 'Admin renombrado' }, w.owner),
      send(
        'PUT',
        `/cms/users/${w.adminId}/access`,
        { role: 'ADMIN', overrides: [{ permission: 'media.use', effect: 'DENY' }] },
        w.owner,
      ),
      send(
        'POST',
        '/auth/password',
        { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
        editor,
      ),
      send('POST', '/auth/logout', undefined, w.admin),
      send(
        'POST',
        '/cms/users/invitations',
        { displayName: 'Otro', email: 'otro@example.invalid', role: 'EDITOR', overrides: [] },
        w.admin,
      ),
    ]);
    for (const response of responses) {
      expect([200, 201, 204, 401, 403]).toContain(response.statusCode);
    }
  });
});
