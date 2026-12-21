import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  pgClientConfig,
  resolveAdminDatabaseTarget,
  resolveTestDatabaseTarget,
  TEST_DATABASE_MARKER,
  TEST_ROLE_MARKER,
  UnsafeTestDatabaseError,
  type TestDatabaseTarget,
} from '../../scripts/test-database-target.mjs';

export {
  resolveAdminDatabaseTarget,
  resolveTestDatabaseTarget,
  UnsafeTestDatabaseError,
  type TestDatabaseTarget,
};

export const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const VIGENTE_DIR = join(BACKEND_DIR, '..', 'docs', 'vigente');
export const PAQUETE_BD_DIR = join(VIGENTE_DIR, '03_datos', 'paquete-bd-v0.3');

/** Destino validado de las pruebas (campos sueltos y url canónica para Prisma CLI). */
export function testTarget(): TestDatabaseTarget {
  return resolveTestDatabaseTarget(process.env);
}

/** Conexión con campos explícitos: ninguna cadena que node-postgres pueda reinterpretar. */
export async function withPg<T>(
  target: TestDatabaseTarget,
  run: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client(pgClientConfig(target, 'faro-de-luz-tests'));
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

export interface CommandResult {
  readonly status: number | null;
  readonly output: string;
}

/**
 * Ejecuta un script npm del backend contra la url canónica validada. Quita las
 * variables PG* para que ni node-postgres ni Prisma elijan otro destino.
 */
export function runNpm(script: string, url: string): CommandResult {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('PG')),
  );
  const result = spawnSync(`npm run --silent ${script}`, {
    cwd: BACKEND_DIR,
    env: { ...env, DATABASE_URL: url, NO_COLOR: '1' },
    encoding: 'utf8',
    shell: true,
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

interface Identity {
  database: string;
  usr: string;
  marker: string | null;
  roleMarker: string | null;
  superuser: boolean;
}

/**
 * Prepara la base de pruebas (F02-H01). Antes de cualquier operación
 * destructiva comprueba, ya conectado, que el destino efectivo es la base
 * aprovisionada: mismo nombre y rol que la URL validada, marca de base
 * desechable y rol sin superusuario. Solo entonces vacía el esquema public y
 * aplica la migración con la misma url canónica.
 */
export async function prepareTestDatabase(
  env: Readonly<Record<string, string | undefined>>,
  migrate: (url: string) => CommandResult = (url) => runNpm('db:migrate', url),
): Promise<void> {
  const target = resolveTestDatabaseTarget(env);
  const client = new pg.Client(pgClientConfig(target, 'faro-de-luz-tests'));
  try {
    await client.connect();
  } catch {
    throw new UnsafeTestDatabaseError(
      `No se pudo conectar a la base de pruebas ${target.database} con el rol ${target.user}. ` +
        'Ejecuta npm run db:test:provision.',
    );
  }
  try {
    const result = await client.query(
      `SELECT current_database() AS database, current_user AS usr,
              shobj_description(d.oid, 'pg_database') AS marker,
              shobj_description(r.oid, 'pg_authid') AS "roleMarker", r.rolsuper AS superuser
       FROM pg_database d JOIN pg_roles r ON r.rolname = current_user
       WHERE d.datname = current_database()`,
    );
    const identity = result.rows[0] as Identity | undefined;
    if (
      identity?.database !== target.database ||
      identity.usr !== target.user ||
      identity.marker !== TEST_DATABASE_MARKER ||
      identity.roleMarker !== TEST_ROLE_MARKER ||
      identity.superuser
    ) {
      throw new UnsafeTestDatabaseError(
        'El destino efectivo no es una base de pruebas aprovisionada (nombre, rol o marcas ' +
          'distintos, o rol superusuario). No se modifica nada.',
      );
    }
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    await client.end();
  }
  const result = migrate(target.url);
  if (result.status !== 0 || !result.output.includes('20261217000100_init')) {
    throw new Error(`prisma migrate deploy falló en la base de pruebas:\n${result.output}`);
  }
}

export function readVigente(...segments: string[]): string {
  return readFileSync(join(VIGENTE_DIR, ...segments), 'utf8');
}

export function readPaqueteBd(...segments: string[]): string {
  return readFileSync(join(PAQUETE_BD_DIR, ...segments), 'utf8');
}
