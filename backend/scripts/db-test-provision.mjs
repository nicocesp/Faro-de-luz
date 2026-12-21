// Aprovisiona la base desechable de pruebas de integración (F02-H01), una vez.
// Con las credenciales de DATABASE_URL (administrador local de desarrollo):
//   1. crea el rol de TEST_DATABASE_URL, sin superusuario, CREATEDB ni CREATEROLE;
//   2. crea la base *_test cuyo propietario es ese rol y la marca como desechable;
//   3. quita CONNECT a PUBLIC sobre la base de DATABASE_URL (su usuario lo conserva),
//      de modo que el rol de pruebas no puede conectarse a la base de desarrollo;
//   4. comprueba ambas cosas conectándose con el rol de pruebas.
// Nunca toma una base existente que no esté marcada ni borra nada.
// Uso: npm run db:test:provision
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  assertLocalAdminUrl,
  pgClientConfig,
  resolveTestDatabaseTarget,
  TEST_DATABASE_MARKER,
} from './test-database-target.mjs';

const envFile = join(dirname(fileURLToPath(import.meta.url)), '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const quote = pg.escapeIdentifier;
const literal = pg.escapeLiteral;

async function main() {
  const target = resolveTestDatabaseTarget(process.env);
  assertLocalAdminUrl(process.env.DATABASE_URL);

  const admin = new pg.Client({
    connectionString: process.env.DATABASE_URL,
    application_name: 'faro-de-luz-provision',
  });
  await admin.connect();
  let devDatabase;
  try {
    const who = await admin.query('SELECT current_database() AS db, current_user AS usr');
    devDatabase = who.rows[0].db;

    // Antes de cambiar nada: nunca se toma una base existente sin la marca.
    const db = await admin.query(
      `SELECT pg_get_userbyid(datdba) AS owner, shobj_description(oid, 'pg_database') AS marker
       FROM pg_database WHERE datname = $1`,
      [target.database],
    );
    if (db.rowCount > 0) {
      const { owner, marker } = db.rows[0];
      if (marker !== TEST_DATABASE_MARKER || owner !== target.user) {
        throw new Error(
          `La base ${target.database} ya existe y no es una base de pruebas aprovisionada ` +
            `(marca o propietario distintos). No se modifica: revísala o bórrala a mano.`,
        );
      }
    }

    const role = await admin.query(
      'SELECT rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = $1',
      [target.user],
    );
    if (role.rowCount === 0) {
      await admin.query(
        `CREATE ROLE ${quote(target.user)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT ` +
          `PASSWORD ${literal(target.password)}`,
      );
      console.log(`Rol de pruebas creado: ${target.user}`);
    } else {
      const r = role.rows[0];
      if (r.rolsuper || r.rolcreatedb || r.rolcreaterole) {
        throw new Error(
          `El rol ${target.user} tiene privilegios de administración; no se usa para pruebas`,
        );
      }
      await admin.query(`ALTER ROLE ${quote(target.user)} PASSWORD ${literal(target.password)}`);
      console.log(`Rol de pruebas existente: ${target.user}`);
    }

    if (db.rowCount === 0) {
      await admin.query(`CREATE DATABASE ${quote(target.database)} OWNER ${quote(target.user)}`);
      await admin.query(
        `COMMENT ON DATABASE ${quote(target.database)} IS ${literal(TEST_DATABASE_MARKER)}`,
      );
      console.log(`Base de pruebas creada y marcada: ${target.database}`);
    } else {
      console.log(`Base de pruebas existente y marcada: ${target.database}`);
    }

    await admin.query(`GRANT CONNECT ON DATABASE ${quote(devDatabase)} TO CURRENT_USER`);
    await admin.query(`REVOKE CONNECT ON DATABASE ${quote(devDatabase)} FROM PUBLIC`);
    await admin.query(`REVOKE ALL ON DATABASE ${quote(devDatabase)} FROM ${quote(target.user)}`);
  } finally {
    await admin.end();
  }

  const asTester = (database) =>
    new pg.Client({ ...pgClientConfig(target, 'faro-de-luz-provision'), database });
  const denied = asTester(devDatabase);
  const reached = await denied.connect().then(
    () => true,
    () => false,
  );
  await denied.end().catch(() => undefined);
  if (reached) throw new Error(`El rol ${target.user} todavía puede conectarse a ${devDatabase}`);
  console.log(`Comprobado: ${target.user} no puede conectarse a ${devDatabase}`);

  const own = asTester(target.database);
  await own.connect();
  const check = await own.query('SELECT current_database() AS db, current_user AS usr');
  await own.end();
  console.log(`Comprobado: ${check.rows[0].usr} conecta a ${check.rows[0].db}`);
}

if (process.env.NODE_ENV === 'production') {
  console.error('El aprovisionamiento de pruebas no se ejecuta con NODE_ENV=production');
  process.exitCode = 1;
} else {
  main().catch((error) => {
    // Solo el mensaje: nunca la cadena de conexión.
    console.error(
      `Aprovisionamiento fallido: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}
