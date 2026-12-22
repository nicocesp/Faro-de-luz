import type { Client } from 'pg';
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
const send = (method: 'POST' | 'GET', url: string, body?: unknown, session?: Session) =>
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
