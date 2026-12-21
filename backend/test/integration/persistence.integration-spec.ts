import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { createApp } from '../../src/bootstrap/create-app.js';
import {
  civilDateToPrisma,
  localTimeToPrisma,
  prismaToCivilDate,
  prismaToLocalTime,
} from '../../src/common/temporal/civil-time.js';
import { loadConfig } from '../../src/config/app-config.js';
import {
  createPrismaClient,
  DATABASE_APPLICATION_NAME,
} from '../../src/infrastructure/persistence/prisma-client.factory.js';
import { runNpm, testTarget, withPg } from './test-database.js';

const target = testTarget();
const url = target.url;
const config = loadConfig({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  ALLOWED_ORIGINS: 'http://localhost:4200',
  DATABASE_URL: url,
  DATABASE_POOL_MAX: '2',
});

/** Conexiones abiertas por el backend en la base de pruebas. */
function backendConnections(): Promise<number> {
  return withPg(target, async (c) => {
    const result = await c.query(
      `SELECT count(*)::int AS n FROM pg_stat_activity
       WHERE application_name = $1 AND datname = current_database()`,
      [DATABASE_APPLICATION_NAME],
    );
    return (result.rows[0] as { n: number }).n;
  });
}

async function eventually(check: () => Promise<boolean>): Promise<boolean> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

function prismaCode(error: unknown): string | undefined {
  return error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
}

// Cliente propio de las pruebas, con otro application_name (el de la URL
// prevalece) para no confundirlo con las conexiones de la aplicación Nest.
const prisma = createPrismaClient({
  url: `${url}${url.includes('?') ? '&' : '?'}application_name=faro-de-luz-tests`,
  poolMax: 2,
});
const ROLLBACK = new Error('rollback intencional de la prueba');

/** Datos sintéticos que nunca se confirman: la transacción se revierte. */
async function inRolledBackTransaction(run: (tx: Prisma.TransactionClient) => Promise<void>) {
  await expect(
    prisma.$transaction(async (tx) => {
      await run(tx);
      throw ROLLBACK;
    }),
  ).rejects.toBe(ROLLBACK);
}

async function fixtureUser(tx: Prisma.TransactionClient, email = 'fixture@example.invalid') {
  const role = await tx.role.findUniqueOrThrow({ where: { code: 'EDITOR' } });
  return tx.user.create({ data: { roleId: role.id, email, displayName: 'Fixture sintético' } });
}

beforeAll(() => {
  const seed = runNpm('db:seed', url);
  expect(seed.status, seed.output).toBe(0);
});

afterAll(async () => {
  await prisma.$disconnect();
});

afterEach(async () => {
  expect(await prisma.user.count()).toBe(0);
  expect(await prisma.contentItem.count()).toBe(0);
});

describe('PersistenceModule en una aplicación Nest real', () => {
  let app: NestFastifyApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('crear la aplicación no abre conexiones; la primera consulta sí', async () => {
    app = await createApp(config);
    await app.init();
    expect(await backendConnections()).toBe(0);
    const client = app.get(PrismaClient);
    expect(await client.permission.count()).toBe(27);
    expect(await backendConnections()).toBeGreaterThanOrEqual(1);
  });

  it('un único cliente compartido: el pool no crece por solicitud', async () => {
    app = await createApp(config);
    await app.init();
    const client = app.get(PrismaClient);
    expect(app.get(PrismaClient) === client).toBe(true);
    await Promise.all(Array.from({ length: 20 }, () => client.role.count()));
    expect(await backendConnections()).toBeLessThanOrEqual(config.database.poolMax);
  });

  it('app.close() (apagado ordenado) cierra todas las conexiones del pool', async () => {
    const closing = await createApp(config);
    await closing.init();
    await closing.get(PrismaClient).role.count();
    expect(await backendConnections()).toBeGreaterThanOrEqual(1);
    await closing.close();
    expect(await eventually(async () => (await backendConnections()) === 0)).toBe(true);
  });

  it('/api/v1/health conserva su contrato y no consulta la base', async () => {
    app = await createApp(config);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const response = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    expect(await backendConnections()).toBe(0);
  });
});

describe('Errores de conexión', () => {
  it.each([
    [
      'contraseña incorrecta',
      url.replace(/:([^:@/]+)@/, ':clave-erronea-9f3k@'),
      'clave-erronea-9f3k',
    ],
    [
      'servidor inaccesible',
      'postgresql://faro:secreta-7h2q@127.0.0.1:1/faro_x_test',
      'secreta-7h2q',
    ],
  ])('%s: falla sin revelar la contraseña', async (_case, badUrl, secret) => {
    const client = createPrismaClient({ url: badUrl, poolMax: 1 });
    try {
      const error = await client.$queryRaw`SELECT 1`.then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(Error);
      const text = `${String(error)} ${JSON.stringify(error)}`;
      expect(text).not.toContain(secret);
    } finally {
      await client.$disconnect();
    }
  });
});

describe('Integridad referencial y restricciones mediante Prisma', () => {
  it('clave única: email duplicado → P2002', async () => {
    await inRolledBackTransaction(async (tx) => {
      await fixtureUser(tx, 'dup@example.invalid');
      const error = await fixtureUser(tx, 'dup@example.invalid').catch((e: unknown) => e);
      expect(prismaCode(error)).toBe('P2002');
    });
  });

  it('clave foránea: rol inexistente → P2003', async () => {
    const error = await prisma.user
      .create({
        data: {
          roleId: '00000000-0000-4000-8000-000000009999',
          email: 'fk@example.invalid',
          displayName: 'Fixture',
        },
      })
      .catch((e: unknown) => e);
    expect(prismaCode(error)).toBe('P2003');
  });

  it('RESTRICT: no se borra un rol con asignaciones', async () => {
    const error = await prisma.role.delete({ where: { code: 'EDITOR' } }).catch((e: unknown) => e);
    expect(prismaCode(error)).toBe('P2003');
    expect(await prisma.rolePermission.count()).toBe(45);
  });

  it('CHECK: email no normalizado es rechazado por PostgreSQL (23514)', async () => {
    const error = await prisma
      .$transaction((tx) => fixtureUser(tx, 'Mayus@Example.invalid'))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect(JSON.stringify(error)).toContain('users_email_normalized_ck');
    expect(JSON.stringify(error)).toContain('23514');
  });

  it('CHECK: clave de página fuera de home/church/new (adenda v0.3)', async () => {
    for (const routeKey of ['contact', 'inicio']) {
      const error = await prisma.contentItem
        .create({ data: { kind: 'PAGE', routeKey } })
        .catch((e: unknown) => e);
      expect(JSON.stringify(error), routeKey).toContain('content_items_route_kind_ck');
    }
  });

  it('CASCADE: borrar una edición elimina su extensión; RESTRICT protege la identidad', async () => {
    await inRolledBackTransaction(async (tx) => {
      const user = await fixtureUser(tx);
      const item = await tx.contentItem.create({
        data: { kind: 'NEWS', routeKey: 'noticia-prueba' },
      });
      const edition = await tx.contentEdition.create({
        data: { contentId: item.id, createdBy: user.id, updatedBy: user.id },
      });
      await tx.newsEdition.create({
        data: { editionId: edition.id, title: 'Prueba', body: { type: 'doc', content: [] } },
      });
      await tx.$executeRaw`SAVEPOINT antes_de_borrar`;
      const restrict = await tx.contentItem
        .delete({ where: { id: item.id } })
        .catch((e: unknown) => e);
      expect(prismaCode(restrict)).toBe('P2003');
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT antes_de_borrar`;
      await tx.contentEdition.delete({ where: { id: edition.id } });
      expect(await tx.newsEdition.count({ where: { editionId: edition.id } })).toBe(0);
    });
  });

  it('una edición publicada y un borrador por contenido: UQ(content_id, stage)', async () => {
    await inRolledBackTransaction(async (tx) => {
      const user = await fixtureUser(tx);
      const item = await tx.contentItem.create({ data: { kind: 'NEWS', routeKey: 'unica' } });
      await tx.contentEdition.create({
        data: { contentId: item.id, createdBy: user.id, updatedBy: user.id },
      });
      await tx.$executeRaw`SAVEPOINT segundo_borrador`;
      const error = await tx.contentEdition
        .create({ data: { contentId: item.id, createdBy: user.id, updatedBy: user.id } })
        .catch((e: unknown) => e);
      expect(prismaCode(error)).toBe('P2002');
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT segundo_borrador`;
    });
  });
});

describe('Transacciones (unidad de trabajo con prisma.$transaction)', () => {
  it('una excepción revierte todo lo escrito en la transacción', async () => {
    await inRolledBackTransaction(async (tx) => {
      await fixtureUser(tx);
      expect(await tx.user.count()).toBe(1);
    });
    expect(await prisma.user.count()).toBe(0);
  });

  it('un fallo de restricción a mitad revierte las escrituras anteriores', async () => {
    const error = await prisma
      .$transaction(async (tx) => {
        await fixtureUser(tx, 'primero@example.invalid');
        await fixtureUser(tx, 'Segundo-Invalido@Example.invalid');
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect(await prisma.user.count({ where: { email: 'primero@example.invalid' } })).toBe(0);
  });

  it('la forma por lotes también es atómica', async () => {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'EDITOR' } });
    const error = await prisma
      .$transaction([
        prisma.user.create({
          data: { roleId: role.id, email: 'lote@example.invalid', displayName: 'F' },
        }),
        prisma.user.create({
          data: { roleId: role.id, email: 'lote@example.invalid', displayName: 'F' },
        }),
      ])
      .catch((e: unknown) => e);
    expect(prismaCode(error)).toBe('P2002');
    expect(await prisma.user.count()).toBe(0);
  });

  it('una transacción confirmada persiste (y se limpia después)', async () => {
    const user = await prisma.$transaction((tx) => fixtureUser(tx, 'confirmado@example.invalid'));
    expect(await prisma.user.count({ where: { id: user.id } })).toBe(1);
    await prisma.user.delete({ where: { id: user.id } });
  });
});

describe('Fechas y horas sobre PostgreSQL real', () => {
  it('la sesión de PostgreSQL trabaja en UTC', async () => {
    const rows = await prisma.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`;
    expect(rows[0]?.tz).toBe('UTC');
  });

  it.each(['UTC', 'America/Bogota', 'Asia/Tokyo', 'Pacific/Kiritimati'])(
    'DATE, TIME(0) y TIMESTAMPTZ no cambian con la zona del proceso (%s)',
    async (zone) => {
      const previous = process.env['TZ'];
      process.env['TZ'] = zone;
      try {
        await inRolledBackTransaction(async (tx) => {
          const user = await fixtureUser(tx);
          const service = await tx.contentItem.create({ data: { kind: 'RECURRING_SERVICE' } });
          const serviceEdition = await tx.contentEdition.create({
            data: { contentId: service.id, createdBy: user.id, updatedBy: user.id },
          });
          await tx.recurringServiceEdition.create({
            data: {
              editionId: serviceEdition.id,
              name: 'Culto dominical',
              weekday: 7,
              startTime: localTimeToPrisma('18:30'),
              endTime: localTimeToPrisma('20:00'),
              endDayOffset: 0,
              validFrom: civilDateToPrisma('2026-12-31'),
              validUntil: civilDateToPrisma('2027-01-01'),
            },
          });
          const stored = await tx.recurringServiceEdition.findUniqueOrThrow({
            where: { editionId: serviceEdition.id },
          });
          expect(prismaToLocalTime(stored.startTime ?? new Date(NaN))).toBe('18:30:00');
          expect(prismaToLocalTime(stored.endTime ?? new Date(NaN))).toBe('20:00:00');
          expect(prismaToCivilDate(stored.validFrom ?? new Date(NaN))).toBe('2026-12-31');
          expect(prismaToCivilDate(stored.validUntil ?? new Date(NaN))).toBe('2027-01-01');
          const raw = await tx.$queryRaw<{ start: string; from: string }[]>`
            SELECT start_time::text AS start, valid_from::text AS from
            FROM recurring_service_editions WHERE edition_id = ${serviceEdition.id}::uuid`;
          expect(raw[0]).toEqual({ start: '18:30:00', from: '2026-12-31' });

          // Instante: 24-dic 19:00 en Bogotá (UTC-5) = 25-dic 00:00 UTC.
          const instant = new Date('2026-12-25T00:00:00.000Z');
          const event = await tx.contentItem.create({
            data: { kind: 'EVENT', routeKey: 'navidad' },
          });
          const eventEdition = await tx.contentEdition.create({
            data: { contentId: event.id, createdBy: user.id, updatedBy: user.id },
          });
          await tx.eventEdition.create({
            data: { editionId: eventEdition.id, title: 'Navidad', startsAt: instant },
          });
          const storedEvent = await tx.eventEdition.findUniqueOrThrow({
            where: { editionId: eventEdition.id },
          });
          expect(storedEvent.startsAt?.toISOString()).toBe(instant.toISOString());
          const bogota = await tx.$queryRaw<{ local: string }[]>`
            SELECT (starts_at AT TIME ZONE 'America/Bogota')::text AS local
            FROM event_editions WHERE edition_id = ${eventEdition.id}::uuid`;
          expect(bogota[0]?.local).toBe('2026-12-24 19:00:00');
        });
      } finally {
        if (previous === undefined) delete process.env['TZ'];
        else process.env['TZ'] = previous;
      }
    },
  );
});

describe('Propietario inicial: qué garantiza PostgreSQL y qué queda para la Fase 03', () => {
  async function owner(
    tx: Prisma.TransactionClient,
    data: Partial<Prisma.UserUncheckedCreateInput> = {},
  ) {
    const role = await tx.role.findUniqueOrThrow({ where: { code: 'OWNER' } });
    return tx.user.create({
      data: {
        roleId: role.id,
        email: 'propietario@example.invalid',
        displayName: 'Sintético',
        ...data,
      },
    });
  }

  it('un OWNER ACTIVE sin hash de contraseña es rechazado (users_active_password_ck)', async () => {
    const error = await prisma
      .$transaction((tx) => owner(tx, { status: 'ACTIVE' }))
      .catch((e: unknown) => e);
    expect(JSON.stringify(error)).toContain('users_active_password_ck');
  });

  it('el primer OWNER no puede recibir una invitación: INVITATION exige emisor', async () => {
    await inRolledBackTransaction(async (tx) => {
      const first = await owner(tx);
      await tx.$executeRaw`SAVEPOINT invitacion`;
      const error = await tx.accessToken
        .create({
          data: {
            userId: first.id,
            kind: 'INVITATION',
            tokenHash: 'a'.repeat(64),
            expiresAt: new Date(Date.now() + 3_600_000),
          },
        })
        .catch((e: unknown) => e);
      expect(JSON.stringify(error)).toContain('access_tokens_issuer_ck');
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT invitacion`;
    });
  });

  it('la auditoría admite eventos SYSTEM sin actor y exige actor en eventos USER', async () => {
    await inRolledBackTransaction(async (tx) => {
      await tx.auditLog.create({
        data: { origin: 'SYSTEM', action: 'bootstrap.owner', targetType: 'user' },
      });
      await tx.$executeRaw`SAVEPOINT auditoria`;
      const error = await tx.auditLog
        .create({ data: { origin: 'USER', action: 'x', targetType: 'user' } })
        .catch((e: unknown) => e);
      expect(JSON.stringify(error)).toContain('audit_logs_actor_ck');
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT auditoria`;
    });
  });

  it('PENDIENTE Fase 03: la base no impide quedarse sin propietario activo (regla de servicio)', async () => {
    await inRolledBackTransaction(async (tx) => {
      const only = await owner(tx, { status: 'ACTIVE', passwordHash: 'solo-prueba-no-es-un-hash' });
      await tx.user.update({ where: { id: only.id }, data: { status: 'DISABLED' } });
      const active = await tx.user.count({ where: { status: 'ACTIVE', role: { code: 'OWNER' } } });
      // PostgreSQL lo acepta: "conservar un propietario activo" se aplicará en NestJS.
      expect(active).toBe(0);
    });
  });
});
