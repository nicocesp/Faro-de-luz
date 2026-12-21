// Destinos de las herramientas de pruebas de integración (F02-H01, H01-A/B/C).
// Lo usan las pruebas (test/integration) y el aprovisionamiento
// (scripts/db-test-provision.mjs). Sin dependencias de Nest ni de Prisma.
import { parse as parsePgUrl } from 'pg-connection-string';

/** Comentario que marca una base como desechable. Solo lo pone el aprovisionamiento. */
export const TEST_DATABASE_MARKER = 'faro-de-luz: base desechable de pruebas de integracion';
/** Comentario que marca un rol como exclusivo de pruebas. Solo lo pone el aprovisionamiento. */
export const TEST_ROLE_MARKER = 'faro-de-luz: rol exclusivo de pruebas de integracion';

export class UnsafeTestDatabaseError extends Error {
  name = 'UnsafeTestDatabaseError';
}

const fail = (message) => {
  throw new UnsafeTestDatabaseError(message);
};

// Formato único admitido para TEST_DATABASE_URL y para la DATABASE_URL de las
// herramientas: usuario, contraseña, servidor local, puerto explícito y base.
// Sin parámetros (?host=, ?port=, ?options=…), fragmentos, sockets ni rutas.
const STRICT_URL =
  /^postgres(?:ql)?:\/\/([a-z][a-z0-9_]{0,62}):([^@/?#\s]+)@(localhost|127\.0\.0\.1|\[::1\]):([0-9]{1,5})\/([a-z][a-z0-9_]{0,62})$/;

function parseStrictLocalUrl(raw, variable) {
  if (!raw) fail(`Falta ${variable} (ver backend/.env.example)`);
  const match = STRICT_URL.exec(raw);
  if (!match) {
    fail(
      `${variable} debe tener exactamente el formato ` +
        'postgresql://usuario:clave@localhost:PUERTO/base, sin parámetros ni fragmentos',
    );
  }
  const [, user, rawPassword, host, rawPort, database] = match;
  const port = Number(rawPort);
  if (port < 1 || port > 65535) fail(`${variable} tiene un puerto fuera de rango`);
  let password;
  try {
    password = decodeURIComponent(rawPassword);
  } catch {
    fail(`${variable} tiene una contraseña mal codificada`);
  }
  // Defensa en profundidad: node-postgres debe interpretar lo mismo.
  const effective = parsePgUrl(raw);
  if (
    effective.host !== host ||
    Number(effective.port) !== port ||
    effective.database !== database ||
    effective.user !== user
  ) {
    fail(`${variable} se interpreta de forma ambigua`);
  }
  return Object.freeze({
    host: host === '[::1]' ? '::1' : host,
    port,
    user,
    password,
    database,
    /** Para Prisma CLI: reconstruida a partir de los campos validados. */
    url: `postgresql://${user}:${encodeURIComponent(password)}@${host}:${port}/${database}`,
  });
}

function rejectProduction(env) {
  if (env.NODE_ENV === 'production') {
    fail('Las herramientas de pruebas no se ejecutan con NODE_ENV=production');
  }
}

/**
 * DATABASE_URL de desarrollo como destino administrativo de las herramientas
 * (aprovisionamiento y recursos temporales de las pruebas): mismo formato
 * estricto y una base que no sea de pruebas.
 */
export function resolveAdminDatabaseTarget(env) {
  rejectProduction(env);
  const admin = parseStrictLocalUrl(env.DATABASE_URL, 'DATABASE_URL');
  if (admin.database.endsWith('_test')) {
    fail('DATABASE_URL debe apuntar a la base de desarrollo, no a una base *_test');
  }
  return admin;
}

/**
 * Valida TEST_DATABASE_URL frente a DATABASE_URL y devuelve el destino
 * explícito que usarán tanto node-postgres (campos sueltos) como Prisma CLI
 * (url canónica). Nunca incluye la URL ni la contraseña en los mensajes.
 */
export function resolveTestDatabaseTarget(env) {
  rejectProduction(env);
  const target = parseStrictLocalUrl(env.TEST_DATABASE_URL, 'TEST_DATABASE_URL');
  if (!target.database.endsWith('_test')) {
    fail('El nombre de la base de pruebas debe terminar en _test');
  }
  const admin = resolveAdminDatabaseTarget(env);
  // Por nombre y no por servidor: localhost, 127.0.0.1 y ::1 son el mismo.
  if (admin.database === target.database) {
    fail('TEST_DATABASE_URL apunta a la misma base que DATABASE_URL');
  }
  if (admin.user === target.user) {
    fail(
      'TEST_DATABASE_URL debe usar un usuario exclusivo de pruebas, distinto del de DATABASE_URL',
    );
  }
  // Ambas son locales; además deben ser el mismo clúster (mismo puerto). Las
  // herramientas lo confirman después, ya conectadas (clusterIdentity).
  if (admin.port !== target.port) {
    fail('DATABASE_URL y TEST_DATABASE_URL deben usar el mismo servidor PostgreSQL local');
  }
  return target;
}

/** Opciones explícitas para node-postgres: sin cadena de conexión que reinterpretar. */
export function pgClientConfig(target, applicationName, database = target.database) {
  return {
    host: target.host,
    port: target.port,
    user: target.user,
    password: target.password,
    database,
    application_name: applicationName,
  };
}

/**
 * Identidad del clúster vista desde una conexión: arranque del postmaster y
 * OID de una base. Dos conexiones que coinciden están en el mismo servidor.
 */
export async function clusterIdentity(client, databaseName) {
  const { rows } = await client.query(
    `SELECT pg_postmaster_start_time()::text AS started,
            (SELECT oid::text FROM pg_database WHERE datname = $1) AS oid`,
    [databaseName],
  );
  return `${rows[0].started}|${rows[0].oid}`;
}
