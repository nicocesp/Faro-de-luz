import { spawnSync } from 'node:child_process';
import { parse as parsePgUrl } from 'pg-connection-string';
import pg from 'pg';
import { pgClientConfig, TEST_ROLE_MARKER } from '../../scripts/test-database-target.mjs';
import {
  createScratchDatabase,
  createScratchRole,
  dropScratchDatabase,
  dropScratchRole,
  RUN_ID,
  RUN_MARKER,
  scratchName,
  type ScratchResource,
} from './scratch-resources.js';
import {
  BACKEND_DIR,
  prepareTestDatabase,
  resolveAdminDatabaseTarget,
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
    // 42501 = insufficient_privilege: autenticado, pero sin CONNECT (no otro fallo).
    expect((error as { code?: string } | undefined)?.code).toBe('42501');
    expect(String(error)).toMatch(/permission denied for database/);
  });
});

describe('F02-H01-C: validación estricta de DATABASE_URL para las herramientas', () => {
  it.each([
    ['protocolo distinto', 'mysql://faro:clave-9x@localhost:5433/faro_dev'],
    ['texto que no es URL', 'faro_dev'],
    ['sin contraseña', 'postgresql://faro@localhost:5433/faro_dev'],
    ['?host= que cambia el servidor', `${DEV}?host=db.example.org`],
    ['?port= que cambia el puerto', `${DEV}?port=5432`],
    ['otros parámetros', `${DEV}?sslmode=require`],
    ['fragmento', `${DEV}#x`],
    ['puerto omitido', 'postgresql://faro:clave-9x@localhost/faro_dev'],
    ['servidor remoto', 'postgresql://faro:clave-9x@db.render.com:5432/faro_dev'],
    ['ruta adicional', 'postgresql://faro:clave-9x@localhost:5433/faro_dev/x'],
    [
      'base de pruebas como administrativa',
      'postgresql://faro:clave-9x@localhost:5433/faro_otra_test',
    ],
    [
      'otro servidor local (puerto distinto al de TEST_DATABASE_URL)',
      'postgresql://faro:clave-9x@localhost:5432/faro_dev',
    ],
  ])('rechaza %s, antes de conectar y sin mostrar la contraseña', (_case, devUrl) => {
    const errors = [
      () => resolveTestDatabaseTarget({ DATABASE_URL: devUrl, TEST_DATABASE_URL: OK }),
      ...(_case.startsWith('otro servidor')
        ? []
        : [() => resolveAdminDatabaseTarget({ DATABASE_URL: devUrl })]),
    ].map((run) => {
      try {
        run();
        return undefined;
      } catch (error) {
        return error;
      }
    });
    for (const error of errors) {
      expect(error).toBeInstanceOf(UnsafeTestDatabaseError);
      expect(String(error)).not.toContain('clave-9x');
    }
  });

  it('rechaza producción también para la URL administrativa', () => {
    expect(() => resolveAdminDatabaseTarget({ NODE_ENV: 'production', DATABASE_URL: DEV })).toThrow(
      UnsafeTestDatabaseError,
    );
  });

  it('acepta la URL administrativa estricta de desarrollo', () => {
    expect(resolveAdminDatabaseTarget({ DATABASE_URL: DEV })).toMatchObject({
      host: 'localhost',
      port: 5433,
      user: 'faro',
      database: 'faro_dev',
    });
  });
});

// ---------------------------------------------------------------------------
// Pruebas con el administrador local (DATABASE_URL): solo recursos temporales
// con nombre único y marca de esta ejecución (F02-H01-A).
// ---------------------------------------------------------------------------
const adminTarget = resolveAdminDatabaseTarget(process.env);
const PORT = String(adminTarget.port);

async function withAdmin<T>(run: (client: pg.Client) => Promise<T>, database?: string): Promise<T> {
  const client = new pg.Client(pgClientConfig(adminTarget, 'faro-de-luz-centinela', database));
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/** 'ok' o el SQLSTATE del intento de autenticación. */
async function login(user: string, password: string, database = 'postgres'): Promise<string> {
  const client = new pg.Client({
    host: adminTarget.host,
    port: adminTarget.port,
    user,
    password,
    database,
  });
  try {
    await client.connect();
    return 'ok';
  } catch (error) {
    return (error as { code?: string }).code ?? 'error';
  } finally {
    await client.end().catch(() => undefined);
  }
}

function provision(testUrl: string, devUrl = adminTarget.url): CommandResult {
  const result = spawnSync('npm run --silent db:test:provision', {
    cwd: BACKEND_DIR,
    env: { ...process.env, DATABASE_URL: devUrl, TEST_DATABASE_URL: testUrl },
    encoding: 'utf8',
    shell: true,
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const databaseExists = (name: string) =>
  withAdmin(
    async (c) =>
      (await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount === 1,
  );

describe('F02-H01: una tabla centinela sobrevive a los destinos rechazados', () => {
  let victim: ScratchResource;
  const victimUrl = (host: string, extra = '') =>
    `postgresql://${adminTarget.user}:${encodeURIComponent(adminTarget.password)}@${host}:${PORT}/${victim.name}${extra}`;
  const otherDev = `postgresql://otro:x@localhost:${PORT}/faro_dev`;

  const migrations: string[] = [];
  const migrate = (url: string): CommandResult => {
    migrations.push(url);
    return { status: 1, output: 'no debía ejecutarse' };
  };

  const sentinel = () =>
    withAdmin(async (client) => {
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
    }, victim.name);

  beforeAll(async () => {
    // Nombre único por ejecución; nunca DROP previo (F02-H01-A).
    victim = await withAdmin((c) => createScratchDatabase(c, () => scratchName('faro_centinela')));
    await withAdmin(
      (c) =>
        c.query(
          "CREATE TABLE centinela (id int PRIMARY KEY, valor text); INSERT INTO centinela VALUES (1, 'no borrar')",
        ),
      victim.name,
    );
    expect(await sentinel()).toEqual({ rows: 1, tables: 1 });
  });

  afterAll(async () => {
    // Solo el recurso de esta ejecución, tras verificar propietario y marca.
    await withAdmin((c) => dropScratchDatabase(c, victim));
  });

  it.each([
    [
      'alias: DATABASE_URL con localhost y TEST_DATABASE_URL con 127.0.0.1',
      () => ({
        DATABASE_URL: victimUrl('localhost'),
        TEST_DATABASE_URL: victimUrl('127.0.0.1').replace(`${adminTarget.user}:`, 'faro_tester:'),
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
        TEST_DATABASE_URL: victimUrl('127.0.0.1').replace(`:${PORT}/`, ':9/') + `?port=${PORT}`,
      }),
    ],
    [
      'puerto omitido',
      () => ({
        DATABASE_URL: otherDev,
        TEST_DATABASE_URL: victimUrl('127.0.0.1').replace(`:${PORT}/`, '/'),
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
      'URL impecable que llega a una base no aprovisionada (sin marcas, rol superusuario)',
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
    const result = provision(target.url.replace(`/${target.database}`, `/${victim.name}`));
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('no es una base de pruebas aprovisionada');
    expect(await sentinel()).toEqual({ rows: 1, tables: 1 });
  });
});

describe('F02-H01-A: una base preexistente sobrevive a una colisión de nombres', () => {
  let existing: ScratchResource;
  const foreignMarker = `faro-de-luz: base ajena simulada ${RUN_ID}`;
  const data = () =>
    withAdmin(
      async (c) => (await c.query('SELECT valor FROM ajena')).rows as { valor: string }[],
      existing.name,
    );

  beforeAll(async () => {
    // Simula una base de otra persona: sin la marca de ejecución de las pruebas.
    const name = scratchName('faro_ajena');
    await withAdmin(async (c) => {
      await c.query(`CREATE DATABASE ${pg.escapeIdentifier(name)}`);
      await c.query(
        `COMMENT ON DATABASE ${pg.escapeIdentifier(name)} IS ${pg.escapeLiteral(foreignMarker)}`,
      );
    });
    existing = { name, marker: foreignMarker };
    await withAdmin(
      (c) => c.query("CREATE TABLE ajena (valor text); INSERT INTO ajena VALUES ('dato ajeno')"),
      name,
    );
  });

  afterAll(async () => {
    await withAdmin((c) => dropScratchDatabase(c, existing));
  });

  it('si el nombre generado ya existe, se elige otro y la base existente no se toca', async () => {
    const names = [existing.name, scratchName('faro_centinela')];
    const created = await withAdmin((c) => createScratchDatabase(c, () => names.shift() ?? ''));
    expect(created.name).not.toBe(existing.name);
    await withAdmin((c) => dropScratchDatabase(c, created));
    expect(await data()).toEqual([{ valor: 'dato ajeno' }]);
  });

  it('si todos los intentos colisionan, se aborta sin tocar nada', async () => {
    await expect(
      withAdmin((c) => createScratchDatabase(c, () => existing.name, 2)),
    ).rejects.toThrow('No se encontró un nombre libre');
    expect(await data()).toEqual([{ valor: 'dato ajeno' }]);
  });

  it('la limpieza se niega a borrar una base que no lleva la marca de esta ejecución', async () => {
    await expect(
      withAdmin((c) => dropScratchDatabase(c, { name: existing.name, marker: RUN_MARKER })),
    ).rejects.toThrow('no es el recurso de esta ejecución');
    expect(await databaseExists(existing.name)).toBe(true);
    expect(await data()).toEqual([{ valor: 'dato ajeno' }]);
  });
});

describe('F02-H01-B: el aprovisionamiento no adopta ni modifica roles ajenos', () => {
  const created: ScratchResource[] = [];
  const ORIGINAL = `original-${RUN_ID}`;

  /** Estado completo del rol, incluido el hash de su contraseña (lectura de administrador). */
  const roleState = (name: string) =>
    withAdmin(async (c) => {
      const { rows } = await c.query(
        `SELECT a.rolsuper, a.rolcreatedb, a.rolcreaterole, a.rolcanlogin, a.rolpassword,
                shobj_description(a.oid, 'pg_authid') AS marker,
                (SELECT array_agg(m.roleid::regrole::text ORDER BY 1) FROM pg_auth_members m
                 WHERE m.member = a.oid) AS memberships
         FROM pg_authid a WHERE a.rolname = $1`,
        [name],
      );
      return rows[0] as Record<string, unknown> | undefined;
    });

  async function scratchRole(prefix: string, marker: string, attributes = '') {
    const role = await withAdmin((c) =>
      createScratchRole(c, `${prefix}_${RUN_ID}`, ORIGINAL, { marker, attributes }),
    );
    created.push(role);
    return role;
  }

  const urlFor = (user: string, password: string) =>
    `postgresql://${user}:${password}@127.0.0.1:${PORT}/${user}_test`;

  afterAll(async () => {
    for (const role of created) await withAdmin((c) => dropScratchRole(c, role));
  });

  it.each([
    [
      'rol ajeno sin marca de pruebas',
      'faro_ajeno',
      RUN_MARKER,
      '',
      ORIGINAL,
      'no fue aprovisionado',
    ],
    [
      'rol marcado pero con CREATEDB',
      'faro_cdb',
      TEST_ROLE_MARKER,
      'CREATEDB',
      ORIGINAL,
      'atributos incompatibles',
    ],
    [
      'rol marcado pero miembro de otro rol',
      'faro_miembro',
      TEST_ROLE_MARKER,
      '',
      ORIGINAL,
      'miembro de otros roles',
    ],
    [
      'rol marcado con otra contraseña en la URL (sin rotación implícita)',
      'faro_clave',
      TEST_ROLE_MARKER,
      '',
      'clave-distinta',
      'No se cambia',
    ],
  ])(
    '%s: se rechaza y el rol queda intacto',
    async (_case, prefix, marker, attributes, urlPassword, message) => {
      const role = await scratchRole(prefix, marker, attributes);
      if (prefix === 'faro_miembro') {
        await withAdmin((c) =>
          c.query(`GRANT pg_read_all_data TO ${pg.escapeIdentifier(role.name)}`),
        );
      }
      const before = await roleState(role.name);
      const result = provision(urlFor(role.name, urlPassword));
      expect(result.status, result.output).not.toBe(0);
      expect(result.output).toContain(message);
      expect(await roleState(role.name)).toEqual(before);
      expect(await login(role.name, ORIGINAL)).toBe('ok');
      if (urlPassword !== ORIGINAL) expect(await login(role.name, urlPassword)).toBe('28P01');
      // Ninguna base creada ni ACL tocada para ese rol.
      expect(await databaseExists(`${role.name}_test`)).toBe(false);
    },
  );

  it('una URL administrativa inválida aborta antes de cualquier cambio', async () => {
    const user = `faro_sin_${RUN_ID}`;
    const result = provision(urlFor(user, 'x'), `${adminTarget.url}?host=127.0.0.1`);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('DATABASE_URL debe tener exactamente el formato');
    expect(await roleState(user)).toBeUndefined();
    expect(await databaseExists(`${user}_test`)).toBe(false);
  });

  it('repetir el aprovisionamiento real no cambia el rol ni su contraseña', async () => {
    const target = testTarget();
    const before = await roleState(target.user);
    const result = provision(target.url);
    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain('sin cambios');
    expect(result.output).toContain('(42501)');
    expect(await roleState(target.user)).toEqual(before);
  });
});
