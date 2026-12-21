import { join } from 'node:path';
import { Argon2PasswordHasher } from '../../src/common/security/password-hasher.js';
import { AuditLog } from '../../src/modules/audit/audit-log.js';
import {
  localMigrationNames,
  OwnerAlreadyExistsError,
  OwnerBootstrapService,
  BootstrapPreconditionError,
} from '../../src/modules/users/owner-bootstrap.service.js';
import { runOwnerBootstrap } from '../../src/cli/bootstrap-owner-command.js';
import { BACKEND_DIR, withPg } from './test-database.js';
import {
  count,
  createTestApp,
  ensureSeed,
  Http,
  independentPrisma,
  resetAccessData,
  target,
} from './support/harness.js';

const MIGRATIONS = localMigrationNames(join(BACKEND_DIR, 'prisma', 'migrations'));
const hasher = new Argon2PasswordHasher();
const PASSWORD = 'clave-del-propietario-sintetico';
let passwordHash: string;

const input = (n = 1) => ({
  email: `propietario${String(n)}@example.invalid`,
  displayName: `Propietario sintético ${String(n)}`,
  passwordHash,
});

beforeAll(async () => {
  passwordHash = await hasher.hash(PASSWORD);
});

beforeEach(async () => {
  await ensureSeed();
  await resetAccessData();
});

// Cada archivo deja la base como la encontró (los de Fase 02 lo verifican en afterEach).
afterAll(async () => {
  await resetAccessData();
});

async function owners(): Promise<number> {
  return count(
    `SELECT count(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'OWNER'`,
  );
}

describe('bootstrap del propietario inicial (F3-03, R05)', () => {
  it('crea OWNER ACTIVE, perfil, tema y exactamente home/church/new en borrador, con una auditoría SYSTEM', async () => {
    const prisma = independentPrisma();
    try {
      const result = await new OwnerBootstrapService(prisma, new AuditLog(), MIGRATIONS).run(
        input(),
      );
      const rows = await withPg(
        target,
        async (c) =>
          (
            await c.query<{
              kind: string;
              route_key: string;
              stage: string;
              revision: number;
              review_state: string;
              created_by: string;
              ext: boolean;
            }>(
              `SELECT ci.kind::text, ci.route_key, ce.stage::text, ce.revision, ce.review_state::text, ce.created_by,
                    (cp.edition_id IS NOT NULL OR te.edition_id IS NOT NULL OR pe.edition_id IS NOT NULL) AS ext
             FROM content_items ci JOIN content_editions ce ON ce.content_id = ci.id
             LEFT JOIN church_profile_editions cp ON cp.edition_id = ce.id
             LEFT JOIN theme_editions te ON te.edition_id = ce.id
             LEFT JOIN page_editions pe ON pe.edition_id = ce.id
             ORDER BY ci.kind, ci.route_key`,
            )
          ).rows,
      );
      expect(rows.map((r) => `${r.kind}:${r.route_key}`)).toEqual(
        ['PROFILE:profile', 'PAGE:church', 'PAGE:home', 'PAGE:new', 'THEME:theme'].sort((a, b) => {
          const order = ['PROFILE', 'PAGE', 'THEME'];
          return (
            order.indexOf(a.split(':')[0] ?? '') - order.indexOf(b.split(':')[0] ?? '') ||
            a.localeCompare(b)
          );
        }),
      );
      expect(
        rows.every(
          (r) =>
            r.stage === 'DRAFT' && r.revision === 1 && r.review_state === 'NOT_REQUESTED' && r.ext,
        ),
      ).toBe(true);
      expect(rows.every((r) => r.created_by === result.ownerId)).toBe(true);
      expect(await count(`SELECT count(*) FROM content_items WHERE route_key = 'contact'`)).toBe(0);
      expect(await count(`SELECT count(*) FROM content_editions WHERE stage = 'PUBLISHED'`)).toBe(
        0,
      );
      expect(await count(`SELECT count(*) FROM page_section_editions`)).toBe(0);
      expect(
        await count(
          `SELECT count(*) FROM users WHERE status = 'ACTIVE' AND password_hash LIKE '$argon2id$%'`,
        ),
      ).toBe(1);
      const audit = await withPg(
        target,
        async (c) =>
          (
            await c.query<Record<string, unknown>>(
              `SELECT origin::text, actor_id, action, details FROM audit_logs`,
            )
          ).rows,
      );
      expect(audit).toEqual([
        {
          origin: 'SYSTEM',
          actor_id: null,
          action: 'owner.bootstrap',
          details: {
            identities: ['PROFILE:profile', 'THEME:theme', 'PAGE:home', 'PAGE:church', 'PAGE:new'],
          },
        },
      ]);
    } finally {
      await prisma.$disconnect();
    }
  });

  it('una segunda ejecución se rechaza sin crear nada', async () => {
    const prisma = independentPrisma();
    try {
      const service = new OwnerBootstrapService(prisma, new AuditLog(), MIGRATIONS);
      await service.run(input(1));
      await expect(service.run(input(2))).rejects.toBeInstanceOf(OwnerAlreadyExistsError);
      expect(await owners()).toBe(1);
      expect(await count('SELECT count(*) FROM content_items')).toBe(5);
      expect(await count('SELECT count(*) FROM audit_logs')).toBe(1);
    } finally {
      await prisma.$disconnect();
    }
  });

  it('cinco procesos simultáneos (pools independientes): exactamente uno crea el propietario', async () => {
    const clients = Array.from({ length: 5 }, () => independentPrisma());
    try {
      const results = await Promise.allSettled(
        clients.map((prisma, i) =>
          new OwnerBootstrapService(prisma, new AuditLog(), MIGRATIONS).run(input(i + 1)),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(rejected).toHaveLength(4);
      expect(rejected.every((r) => r.reason instanceof OwnerAlreadyExistsError)).toBe(true);
      expect(await owners()).toBe(1);
      expect(await count('SELECT count(*) FROM users')).toBe(1);
      expect(await count('SELECT count(*) FROM content_items')).toBe(5);
      expect(await count('SELECT count(*) FROM content_editions')).toBe(5);
      expect(await count(`SELECT count(*) FROM audit_logs WHERE action = 'owner.bootstrap'`)).toBe(
        1,
      );
    } finally {
      await Promise.all(clients.map((c) => c.$disconnect()));
    }
  });

  it('el bloqueo FOR UPDATE del rol OWNER hace esperar a la segunda ejecución y luego la rechaza', async () => {
    const prisma = independentPrisma();
    try {
      await withPg(target, async (holder) => {
        await holder.query('BEGIN');
        await holder.query(`SELECT id FROM roles WHERE code = 'OWNER' FOR UPDATE`);
        const pending = new OwnerBootstrapService(prisma, new AuditLog(), MIGRATIONS)
          .run(input(2))
          .then(
            () => 'creado',
            (error: unknown) =>
              error instanceof OwnerAlreadyExistsError ? 'rechazado' : `error: ${String(error)}`,
          );
        // La segunda ejecución queda bloqueada esperando la fila (wait_event Lock).
        let waiting = 0;
        for (let i = 0; i < 50 && waiting === 0; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          waiting =
            (
              await holder.query<{ n: number }>(
                `SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()`,
              )
            ).rows[0]?.n ?? 0;
        }
        expect(waiting).toBe(1);
        // El "primer proceso" confirma su propietario mientras la otra espera.
        await holder.query(
          `INSERT INTO users (role_id, email, display_name, password_hash, status)
           SELECT id, 'primero@example.invalid', 'Primero', $1, 'ACTIVE' FROM roles WHERE code = 'OWNER'`,
          [passwordHash],
        );
        await holder.query('COMMIT');
        expect(await pending).toBe('rechazado');
      });
      expect(await owners()).toBe(1);
      expect(await count('SELECT count(*) FROM content_items')).toBe(0);
    } finally {
      await prisma.$disconnect();
    }
  });

  it('un fallo a mitad de la transacción (auditoría) revierte usuario, identidades y borradores', async () => {
    const prisma = independentPrisma();
    await withPg(target, (c) =>
      c.query(`CREATE FUNCTION pruebas_falla_auditoria() RETURNS trigger LANGUAGE plpgsql AS $$
               BEGIN RAISE EXCEPTION 'fallo inducido'; END $$;
               CREATE TRIGGER pruebas_falla_auditoria BEFORE INSERT ON audit_logs
               FOR EACH ROW EXECUTE FUNCTION pruebas_falla_auditoria();`),
    );
    try {
      await expect(
        new OwnerBootstrapService(prisma, new AuditLog(), MIGRATIONS).run(input()),
      ).rejects.toThrow();
      for (const table of [
        'users',
        'content_items',
        'content_editions',
        'church_profile_editions',
        'theme_editions',
        'page_editions',
        'audit_logs',
      ]) {
        expect(await count(`SELECT count(*) FROM ${table}`)).toBe(0);
      }
    } finally {
      await withPg(target, (c) =>
        c.query(
          'DROP TRIGGER pruebas_falla_auditoria ON audit_logs; DROP FUNCTION pruebas_falla_auditoria();',
        ),
      );
      await prisma.$disconnect();
    }
    // Tras el fallo se puede inicializar normalmente.
    const retry = independentPrisma();
    try {
      await new OwnerBootstrapService(retry, new AuditLog(), MIGRATIONS).run(input());
      expect(await owners()).toBe(1);
    } finally {
      await retry.$disconnect();
    }
  });

  it.each([
    [
      'migración pendiente',
      [...MIGRATIONS, '29991231000000_pendiente'],
      () => Promise.resolve(),
      'migraciones sin aplicar',
    ],
    [
      'seed incompleto',
      MIGRATIONS,
      async () =>
        withPg(target, (c) =>
          c.query(
            `DELETE FROM role_permissions WHERE role_id = (SELECT id FROM roles WHERE code='EDITOR') AND permission_id = (SELECT id FROM permissions WHERE code='media.use')`,
          ),
        ),
      'catálogo no coincide',
    ],
    [
      'identidades previas sin propietario',
      MIGRATIONS,
      async () =>
        withPg(target, (c) =>
          c.query(`INSERT INTO content_items (kind, route_key) VALUES ('THEME','theme')`),
        ),
      'estado inicial',
    ],
  ])('rechaza con %s sin cambios', async (_case, migrations, arrange, message) => {
    await arrange();
    const before = await count('SELECT count(*) FROM content_items');
    const prisma = independentPrisma();
    try {
      const error = await new OwnerBootstrapService(prisma, new AuditLog(), migrations)
        .run(input())
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BootstrapPreconditionError);
      expect((error as Error).message).toContain(message);
      expect(await count('SELECT count(*) FROM users')).toBe(0);
      expect(await count('SELECT count(*) FROM content_items')).toBe(before);
    } finally {
      await prisma.$disconnect();
      await ensureSeed();
    }
  });

  it('el comando completo crea un propietario que puede iniciar sesión y no imprime secretos', async () => {
    const prisma = independentPrisma();
    const lines: string[] = [];
    const answers = ['Pastor Sintético', 'PASTOR@example.invalid'];
    const hidden = [PASSWORD, PASSWORD];
    try {
      const code = await runOwnerBootstrap(
        {
          prompter: {
            ask: () => Promise.resolve(answers.shift() ?? ''),
            askHidden: () => Promise.resolve(hidden.shift() ?? ''),
          },
          print: (line) => lines.push(line),
        },
        hasher,
        new OwnerBootstrapService(prisma, new AuditLog(), MIGRATIONS),
      );
      expect(code).toBe(0);
      const stored = await withPg(
        target,
        async (c) =>
          (await c.query<{ password_hash: string }>('SELECT password_hash FROM users')).rows[0]
            ?.password_hash ?? '',
      );
      expect(lines.join('\n')).not.toContain(PASSWORD);
      expect(lines.join('\n')).not.toContain(stored);
    } finally {
      await prisma.$disconnect();
    }
    const app = await createTestApp();
    try {
      const me = await new Http(app.app).login('pastor@example.invalid', PASSWORD);
      const response = await new Http(app.app).request('GET', '/auth/me', { session: me });
      expect(response.json()).toMatchObject({
        role: 'OWNER',
        permissions: expect.arrayContaining(['users.manage', 'audit.read']) as unknown,
      });
      expect(response.json<{ permissions: string[] }>().permissions).toHaveLength(27);
    } finally {
      await app.close();
    }
  });
});
