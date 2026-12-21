// Aprovisiona la base desechable de pruebas de integración (F02-H01, H01-B/C).
// Con las credenciales de DATABASE_URL (administrador local de desarrollo):
//   1. valida ambas URL y comprueba TODAS las precondiciones sin cambiar nada;
//   2. crea, si faltan, el rol de TEST_DATABASE_URL (sin privilegios ni
//      membresías, marcado como exclusivo de pruebas) y la base *_test de la que
//      es propietario (marcada como desechable);
//   3. quita CONNECT a PUBLIC sobre la base de DATABASE_URL (su usuario lo conserva);
//   4. comprueba que el rol de pruebas no puede conectarse a desarrollo (42501)
//      y que ambas conexiones ven el mismo clúster.
// Nunca adopta un rol ni una base que no lleven su marca, nunca cambia
// contraseñas y nunca borra nada. Repetirlo no cambia nada.
// Uso: npm run db:test:provision
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  clusterIdentity,
  pgClientConfig,
  resolveAdminDatabaseTarget,
  resolveTestDatabaseTarget,
  TEST_DATABASE_MARKER,
  TEST_ROLE_MARKER,
} from './test-database-target.mjs';

const envFile = join(dirname(fileURLToPath(import.meta.url)), '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const quote = pg.escapeIdentifier;
const literal = pg.escapeLiteral;
const APP = 'faro-de-luz-provision';

/** Intenta autenticarse como el rol de pruebas. Devuelve el SQLSTATE o 'ok'. */
async function tryLogin(target, database) {
  const client = new pg.Client(pgClientConfig(target, APP, database));
  try {
    await client.connect();
    return 'ok';
  } catch (error) {
    return error?.code ?? 'error';
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function main() {
  // Todas las validaciones de URL antes de conectar (H01-C).
  const target = resolveTestDatabaseTarget(process.env);
  const adminTarget = resolveAdminDatabaseTarget(process.env);

  const admin = new pg.Client(pgClientConfig(adminTarget, APP));
  await admin.connect();
  let devDatabase;
  try {
    // ---- Precondiciones: solo lectura ----
    const who = await admin.query('SELECT current_database() AS db, current_user AS usr');
    devDatabase = who.rows[0].db;
    if (devDatabase !== adminTarget.database || who.rows[0].usr !== adminTarget.user) {
      throw new Error('La conexión administrativa no llegó a la base y usuario de DATABASE_URL');
    }

    const db = await admin.query(
      `SELECT pg_get_userbyid(datdba) AS owner, shobj_description(oid, 'pg_database') AS marker
       FROM pg_database WHERE datname = $1`,
      [target.database],
    );
    const dbExists = db.rowCount > 0;
    if (
      dbExists &&
      (db.rows[0].marker !== TEST_DATABASE_MARKER || db.rows[0].owner !== target.user)
    ) {
      throw new Error(
        `La base ${target.database} ya existe y no es una base de pruebas aprovisionada ` +
          '(marca o propietario distintos). No se modifica.',
      );
    }

    const role = await admin.query(
      `SELECT r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls,
              r.rolcanlogin, shobj_description(r.oid, 'pg_authid') AS marker,
              (SELECT count(*)::int FROM pg_auth_members m WHERE m.member = r.oid) AS memberships
       FROM pg_roles r WHERE r.rolname = $1`,
      [target.user],
    );
    const roleExists = role.rowCount > 0;
    if (roleExists) {
      const r = role.rows[0];
      if (r.marker !== TEST_ROLE_MARKER) {
        throw new Error(
          `El rol ${target.user} ya existe y no fue aprovisionado para pruebas. ` +
            'No se adopta ni se modifica: usa otro usuario en TEST_DATABASE_URL.',
        );
      }
      if (
        r.rolsuper ||
        r.rolcreatedb ||
        r.rolcreaterole ||
        r.rolreplication ||
        r.rolbypassrls ||
        !r.rolcanlogin
      ) {
        throw new Error(
          `El rol ${target.user} tiene atributos incompatibles con un rol de pruebas`,
        );
      }
      if (r.memberships > 0) {
        throw new Error(`El rol ${target.user} es miembro de otros roles; no se usa para pruebas`);
      }
      // Sin rotación implícita: la contraseña de la URL debe ser la vigente.
      // 42501 significa autenticado pero sin CONNECT: la contraseña es correcta.
      const login = await tryLogin(target, dbExists ? target.database : devDatabase);
      if (login !== 'ok' && login !== '42501') {
        throw new Error(
          `La contraseña de TEST_DATABASE_URL no es la del rol ${target.user} (${login}). ` +
            'No se cambia: corrige la URL o la contraseña a mano.',
        );
      }
    } else if (dbExists) {
      throw new Error(`La base ${target.database} existe sin su rol de pruebas; no se modifica`);
    }

    // ---- Cambios: solo los que faltan ----
    if (!roleExists) {
      await admin.query(
        `CREATE ROLE ${quote(target.user)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE ` +
          `NOREPLICATION NOBYPASSRLS PASSWORD ${literal(target.password)}`,
      );
      await admin.query(`COMMENT ON ROLE ${quote(target.user)} IS ${literal(TEST_ROLE_MARKER)}`);
      console.log(`Rol de pruebas creado y marcado: ${target.user}`);
    } else {
      console.log(`Rol de pruebas existente, marcado y sin cambios: ${target.user}`);
    }
    if (!dbExists) {
      await admin.query(`CREATE DATABASE ${quote(target.database)} OWNER ${quote(target.user)}`);
      await admin.query(
        `COMMENT ON DATABASE ${quote(target.database)} IS ${literal(TEST_DATABASE_MARKER)}`,
      );
      console.log(`Base de pruebas creada y marcada: ${target.database}`);
    } else {
      console.log(`Base de pruebas existente, marcada y sin cambios: ${target.database}`);
    }
    await admin.query(`GRANT CONNECT ON DATABASE ${quote(devDatabase)} TO CURRENT_USER`);
    await admin.query(`REVOKE CONNECT ON DATABASE ${quote(devDatabase)} FROM PUBLIC`);
    await admin.query(`REVOKE ALL ON DATABASE ${quote(devDatabase)} FROM ${quote(target.user)}`);

    // ---- Comprobaciones finales ----
    const denied = await tryLogin(target, devDatabase);
    if (denied !== '42501') {
      throw new Error(
        `Se esperaba 42501 al conectar ${target.user} a ${devDatabase}; resultado: ${denied}`,
      );
    }
    console.log(`Comprobado: ${target.user} no puede conectarse a ${devDatabase} (42501)`);

    const own = new pg.Client(pgClientConfig(target, APP));
    await own.connect();
    try {
      const check = await own.query('SELECT current_database() AS db, current_user AS usr');
      const same =
        (await clusterIdentity(own, target.database)) ===
        (await clusterIdentity(admin, target.database));
      if (!same)
        throw new Error('La conexión de pruebas y la administrativa ven clústeres distintos');
      console.log(
        `Comprobado: ${check.rows[0].usr} conecta a ${check.rows[0].db} en el mismo clúster`,
      );
    } finally {
      await own.end();
    }
  } finally {
    await admin.end();
  }
}

main().catch((error) => {
  // Solo el mensaje: nunca la cadena de conexión.
  console.error(
    `Aprovisionamiento rechazado: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
