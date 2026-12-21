import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const VIGENTE_DIR = join(BACKEND_DIR, '..', 'docs', 'vigente');
export const PAQUETE_BD_DIR = join(VIGENTE_DIR, '03_datos', 'paquete-bd-v0.3');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export class UnsafeTestDatabaseError extends Error {
  override name = 'UnsafeTestDatabaseError';
}

function databaseName(url: URL): string {
  return decodeURIComponent(url.pathname.slice(1));
}

/**
 * Garantiza que las pruebas destructivas solo toquen una base desechable:
 * servidor local, nombre terminado en _test y distinta de DATABASE_URL.
 * Los mensajes nunca incluyen la URL (contiene la contraseña).
 */
export function assertSafeTestDatabase(env: Readonly<Record<string, string | undefined>>): string {
  const raw = env['TEST_DATABASE_URL'];
  if (!raw) throw new UnsafeTestDatabaseError('Falta TEST_DATABASE_URL (ver backend/.env.example)');
  if (env['NODE_ENV'] === 'production') {
    throw new UnsafeTestDatabaseError(
      'No se ejecutan pruebas de integración con NODE_ENV=production',
    );
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeTestDatabaseError('TEST_DATABASE_URL no es una URL válida');
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new UnsafeTestDatabaseError('TEST_DATABASE_URL debe usar postgresql://');
  }
  if (!LOCAL_HOSTS.has(url.hostname)) {
    throw new UnsafeTestDatabaseError('TEST_DATABASE_URL debe apuntar a un servidor local');
  }
  const name = databaseName(url);
  if (!/^[a-z0-9_]+_test$/.test(name)) {
    throw new UnsafeTestDatabaseError('El nombre de la base de pruebas debe terminar en _test');
  }
  const devRaw = env['DATABASE_URL'];
  if (devRaw) {
    try {
      const dev = new URL(devRaw);
      if (dev.hostname === url.hostname && dev.port === url.port && databaseName(dev) === name) {
        throw new UnsafeTestDatabaseError('TEST_DATABASE_URL no puede ser la base de DATABASE_URL');
      }
    } catch (error) {
      if (error instanceof UnsafeTestDatabaseError) throw error;
    }
  }
  return raw;
}

export function testDatabaseUrl(): string {
  return assertSafeTestDatabase(process.env);
}

export async function withPg<T>(url: string, run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url, application_name: 'faro-de-luz-tests' });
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

/** Ejecuta un script npm del backend contra la base de pruebas. */
export function runNpm(script: string, url: string): CommandResult {
  const result = spawnSync(`npm run --silent ${script}`, {
    cwd: BACKEND_DIR,
    env: { ...process.env, DATABASE_URL: url, NO_COLOR: '1' },
    encoding: 'utf8',
    shell: true,
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

export function readVigente(...segments: string[]): string {
  return readFileSync(join(VIGENTE_DIR, ...segments), 'utf8');
}

export function readPaqueteBd(...segments: string[]): string {
  return readFileSync(join(PAQUETE_BD_DIR, ...segments), 'utf8');
}
