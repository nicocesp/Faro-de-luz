import { spawnSync } from 'node:child_process';
import { parse as parsePgUrl } from 'pg-connection-string';
import pg from 'pg';
import {
  BACKEND_DIR,
  prepareTestDatabase,
  resolveTestDatabaseTarget,
  testTarget,
  UnsafeTestDatabaseError,
  withPg,
  type CommandResult,
} from './test-database.js';

// Valores de ejemplo: ninguna de estas URL se usa para conectar.
const DEV = 'postgresql://faro:clave-9x@localhost:5433/faro_dev';
const OK = 'postgresql://faro_tester:clave-9x@127.0.0.1:5433/faro_test';

function rejection(env: Record<string, string | undefined>): unknown {
  try {
    resolveTestDatabaseTarget(env);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('F02-H01: validación estricta de TEST_DATABASE_URL', () => {
  it.each([
    ['sin TEST_DATABASE_URL', { DATABASE_URL: DEV }],
    ['sin DATABASE_URL para comparar', { DATABASE_URL: undefined, TEST_DATABASE_URL: OK }],
    // Alias de localhost: misma base con distinta apariencia.
    [
      'alias 127.0.0.1 de la base de localhost',
      {
        DATABASE_URL: DEV,
        TEST_DATABASE_URL: 'postgresql://faro_tester:clave-9x@127.0.0.1:5433/faro_dev',
      },
    ],
    [
      'alias localhost de la base de 127.0.0.1 (ambas *_test)',
      {
        DATABASE_URL: 'postgresql://faro:clave-9x@127.0.0.1:5433/faro_test',
        TEST_DATABASE_URL: 'postgresql://faro_tester:clave-9x@localhost:5433/faro_test',
      },
    ],
    [
      'alias [::1] de la misma base',
      {
        DATABASE_URL: 'postgresql://faro:clave-9x@localhost:5433/faro_test',
        TEST_DATABASE_URL: 'postgresql://faro_tester:clave-9x@[::1]:5433/faro_test',
      },
    ],
    [
      'misma base aunque DATABASE_URL cambie el servidor con ?host=',
      {
        DATABASE_URL: 'postgresql://faro:clave-9x@db.example.org:5432/faro_test?host=127.0.0.1',
        TEST_DATABASE_URL: OK,
      },
    ],
    // Parámetros que cambian el destino efectivo de node-postgres.
    ['?host= que cambia el servidor', { TEST_DATABASE_URL: `${OK}?host=db.example.org` }],
    ['?host= con un socket local', { TEST_DATABASE_URL: `${OK}?host=/var/run/postgresql` }],
    ['?port= que cambia el puerto', { TEST_DATABASE_URL: `${OK}?port=5432` }],
    ['?options= que cambia la sesión', { TEST_DATABASE_URL: `${OK}?options=-c%20search_path%3Dx` }],
    ['cualquier otro parámetro', { TEST_DATABASE_URL: `${OK}?sslmode=disable` }],
    ['fragmento', { TEST_DATABASE_URL: `${OK}#faro_dev` }],
    // URL mal formadas.
    ['texto que no es URL', { TEST_DATABASE_URL: 'faro_test' }],
    [
      'protocolo distinto',
      { TEST_DATABASE_URL: 'mysql://faro_tester:clave-9x@127.0.0.1:5433/faro_test' },
    ],
    ['sin contraseña', { TEST_DATABASE_URL: 'postgresql://faro_tester@127.0.0.1:5433/faro_test' }],
    [
      'ruta adicional',
      { TEST_DATABASE_URL: 'postgresql://faro_tester:clave-9x@127.0.0.1:5433/faro_test/x' },
    ],
    [
      'dos arrobas',
      { TEST_DATABASE_URL: 'postgresql://faro_tester:clave@9x@127.0.0.1:5433/faro_test' },
    ],
    [
      'contraseña mal codificada',
      { TEST_DATABASE_URL: 'postgresql://faro_tester:%E0%A4%A@127.0.0.1:5433/faro_test' },
    ],
    [
      'mayúsculas o espacios',
      { TEST_DATABASE_URL: ' postgresql://faro_tester:clave-9x@127.0.0.1:5433/Faro_Test' },
    ],
    // Puertos.
    [
      'puerto omitido',
      { TEST_DATABASE_URL: 'postgresql://faro_tester:clave-9x@127.0.0.1/faro_test' },
    ],
    [
      'puerto fuera de rango',
      { TEST_DATABASE_URL: 'postgresql://faro_tester:clave-9x@127.0.0.1:70000/faro_test' },
    ],
    // Destinos no autorizados.
    [
      'servidor remoto',
      { TEST_DATABASE_URL: 'postgresql://faro_tester:clave-9x@db.render.com:5432/faro_test' },
    ],
    [
      'IP de la red local',
      { TEST_DATABASE_URL: 'postgresql://faro_tester:clave-9x@192.168.1.10:5433/faro_test' },
    ],
    [
      'base sin sufijo _test',
      { TEST_DATABASE_URL: 'postgresql://faro_tester:clave-9x@127.0.0.1:5433/faro_prod' },
    ],
    // Coincidencia con desarrollo y credenciales compartidas.
    [
      'mismo nombre de base que DATABASE_URL',
      { DATABASE_URL: OK.replace('faro_tester', 'faro'), TEST_DATABASE_URL: OK },
    ],
    ['mismo usuario que DATABASE_URL', { TEST_DATABASE_URL: OK.replace('faro_tester', 'faro') }],
    // Producción.
    ['NODE_ENV=production', { NODE_ENV: 'production', TEST_DATABASE_URL: OK }],
  ])('rechaza %s, sin mostrar la contraseña', (_case, env) => {
    const error = rejection({ DATABASE_URL: DEV, ...env });
    expect(error).toBeInstanceOf(UnsafeTestDatabaseError);
    expect(String(error)).not.toContain('clave-9x');
  });

  it('acepta el formato estricto y devuelve un destino explícito y canónico', () => {
    const target = resolveTestDatabaseTarget({ DATABASE_URL: DEV, TEST_DATABASE_URL: OK });
    expect(target).toEqual({
      host: '127.0.0.1',
      port: 5433,
      user: 'faro_tester',
      password: 'clave-9x',
      database: 'faro_test',
      url: OK,
    });
    // node-postgres interpreta la url canónica exactamente igual.
    expect(parsePgUrl(target.url)).toMatchObject({
      host: '127.0.0.1',
      port: '5433',
      user: 'faro_tester',
      database: 'faro_test',
    });
  });

  it('las pruebas se ejecutan como el rol de pruebas en la base *_test, nunca en desarrollo', async () => {
    const target = testTarget();
    const who = await withPg(target, async (c) => {
      const r = await c.query(
        `SELECT current_database() AS db, current_user AS usr, r.rolsuper AS su
         FROM pg_roles r WHERE r.rolname = current_user`,
      );
      return r.rows[0] as { db: string; usr: string; su: boolean };
    });
    expect(who).toEqual({ db: target.database, usr: target.user, su: false });
  });

  it('el rol de pruebas no puede conectarse a la base de desarrollo', async () => {
    const target = testTarget();
    const dev = parsePgUrl(process.env['DATABASE_URL'] ?? '');
    const client = new pg.Client({
      host: target.host,
      port: target.port,
      user: target.user,
      password: target.password,
      database: dev.database ?? '',
    });
    const error = await client.connect().then(
      () => undefined,
      (e: unknown) => e,
    );
    await client.end().catch(() => undefined);
    expect(String(error)).toMatch(/permission denied for database/);
  });
});

describe('F02-H01: una tabla centinela sobrevive a los destinos rechazados', () => {
  // Base desechable creada con el administrador local (DATABASE_URL). Su nombre
  // termina en _test a propósito: el sufijo no basta para borrarla.
  const VICTIM = 'faro_centinela_test';
  const admin = parsePgUrl(process.env['DATABASE_URL'] ?? '');
  const adminUser = admin.user ?? '';
  const adminPassword = encodeURIComponent(admin.password ?? '');
  const port = admin.port ?? '';
  const adminClient = (database: string) =>
    new pg.Client({
      host: admin.host ?? '',
      port: Number(port),
      user: adminUser,
      password: admin.password ?? '',
      database,
      application_name: 'faro-de-luz-centinela',
    });
  const victimUrl = (host: string, extra = '') =>
    `postgresql://${adminUser}:${adminPassword}@${host}:${port}/${VICTIM}${extra}`;

  const migrations: string[] = [];
  const migrate = (url: string): CommandResult => {
    migrations.push(url);
    return { status: 1, output: 'no debía ejecutarse' };
  };

  async function sentinel(): Promise<{ rows: number; tables: number }> {
    const client = adminClient(VICTIM);
    await client.connect();
    try {
      const rows = await client.query(
        "SELECT count(*)::int AS n FROM centinela WHERE valor = 'no borrar'",
      );
      const tables = await client.query(
        "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'",
      );
      return {
        rows: (rows.rows[0] as { n: number }).n,
        tables: (tables.rows[0] as { n: number }).n,
      };
    } finally {
      await client.end();
    }
  }

  beforeAll(async () => {
    const maintenance = adminClient(parsePgUrl(process.env['DATABASE_URL'] ?? '').database ?? '');
    await maintenance.connect();
    await maintenance.query(`DROP DATABASE IF EXISTS ${VICTIM} WITH (FORCE)`);
    await maintenance.query(`CREATE DATABASE ${VICTIM}`);
    await maintenance.end();
    const client = adminClient(VICTIM);
    await client.connect();
    await client.query(
      "CREATE TABLE centinela (id int PRIMARY KEY, valor text); INSERT INTO centinela VALUES (1, 'no borrar')",
    );
    await client.end();
    expect(await sentinel()).toEqual({ rows: 1, tables: 1 });
  });

  afterAll(async () => {
    const maintenance = adminClient(parsePgUrl(process.env['DATABASE_URL'] ?? '').database ?? '');
    await maintenance.connect();
    await maintenance.query(`DROP DATABASE IF EXISTS ${VICTIM} WITH (FORCE)`);
    await maintenance.end();
  });

  const otherDev = 'postgresql://otro:x@localhost:5433/faro_dev';

  it.each([
    [
      'alias: DATABASE_URL con localhost y TEST_DATABASE_URL con 127.0.0.1',
      () => ({
        DATABASE_URL: victimUrl('localhost'),
        TEST_DATABASE_URL: victimUrl('127.0.0.1').replace(`${adminUser}:`, 'faro_tester:'),
      }),
    ],
    [
      '?host= que redirige al servidor de la víctima',
      () => ({
        DATABASE_URL: otherDev,
        TEST_DATABASE_URL: victimUrl('203.0.113.9', '?host=127.0.0.1'),
      }),
    ],
    [
      '?port= que redirige al puerto de la víctima',
      () => ({
        DATABASE_URL: otherDev,
        TEST_DATABASE_URL: victimUrl('127.0.0.1').replace(`:${port}/`, ':9/') + `?port=${port}`,
      }),
    ],
    [
      'puerto omitido',
      () => ({
        DATABASE_URL: otherDev,
        TEST_DATABASE_URL: victimUrl('127.0.0.1').replace(`:${port}/`, '/'),
      }),
    ],
    [
      'URL mal formada',
      () => ({ DATABASE_URL: otherDev, TEST_DATABASE_URL: `${victimUrl('127.0.0.1')}#x` }),
    ],
    [
      'producción',
      () => ({
        NODE_ENV: 'production',
        DATABASE_URL: otherDev,
        TEST_DATABASE_URL: victimUrl('127.0.0.1'),
      }),
    ],
    [
      'URL impecable que llega a una base no aprovisionada (sin marca, rol superusuario)',
      () => ({ DATABASE_URL: otherDev, TEST_DATABASE_URL: victimUrl('127.0.0.1') }),
    ],
  ])('%s: se rechaza y la centinela sigue intacta', async (_case, env) => {
    await expect(prepareTestDatabase(env(), migrate)).rejects.toBeInstanceOf(
      UnsafeTestDatabaseError,
    );
    expect(migrations).toEqual([]);
    expect(await sentinel()).toEqual({ rows: 1, tables: 1 });
  });

  it('el aprovisionamiento se niega a tomar una base existente sin marca', async () => {
    const target = testTarget();
    const result = spawnSync('npm run --silent db:test:provision', {
      cwd: BACKEND_DIR,
      env: {
        ...process.env,
        TEST_DATABASE_URL: target.url.replace(`/${target.database}`, `/${VICTIM}`),
      },
      encoding: 'utf8',
      shell: true,
    });
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('no es una base de pruebas aprovisionada');
    expect(await sentinel()).toEqual({ rows: 1, tables: 1 });
  });
});
