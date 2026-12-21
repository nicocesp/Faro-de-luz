// Destino de las pruebas de integración destructivas (F02-H01).
// Lo usan las pruebas (test/integration) y el aprovisionamiento
// (scripts/db-test-provision.mjs). Sin dependencias de Nest ni de Prisma.
import { parse as parsePgUrl } from 'pg-connection-string';

/** Comentario que marca una base como desechable. Solo lo pone el aprovisionamiento. */
export const TEST_DATABASE_MARKER = 'faro-de-luz: base desechable de pruebas de integracion';

export class UnsafeTestDatabaseError extends Error {
  name = 'UnsafeTestDatabaseError';
}

const fail = (message) => {
  throw new UnsafeTestDatabaseError(message);
};

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

// Formato único admitido: usuario, contraseña, servidor local, puerto explícito
// y base. Sin parámetros (?host=, ?port=, ?options=…), fragmentos, sockets ni rutas.
const STRICT_URL =
  /^postgres(?:ql)?:\/\/([a-z][a-z0-9_]{0,62}):([^@/?#\s]+)@(localhost|127\.0\.0\.1|\[::1\]):([0-9]{1,5})\/([a-z][a-z0-9_]{0,62})$/;

function decodePassword(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return fail('TEST_DATABASE_URL tiene una contraseña mal codificada');
  }
}

/** Servidor, puerto y base efectivos de DATABASE_URL tal como los usaría node-postgres. */
function effectiveDevTarget(raw) {
  let parsed;
  try {
    parsed = parsePgUrl(raw);
  } catch {
    return fail('DATABASE_URL no es una URL válida');
  }
  const host = String(parsed.host ?? 'localhost');
  return {
    local: LOOPBACK_HOSTS.has(host),
    port: Number(parsed.port || 5432),
    database: String(parsed.database ?? ''),
    user: String(parsed.user ?? ''),
  };
}

/**
 * Valida TEST_DATABASE_URL y devuelve el destino explícito que usarán tanto
 * node-postgres (campos sueltos, sin cadena) como Prisma CLI (url canónica).
 * Nunca incluye la URL ni la contraseña en los mensajes.
 */
export function resolveTestDatabaseTarget(env) {
  if (env.NODE_ENV === 'production') {
    fail('No se ejecutan pruebas de integración con NODE_ENV=production');
  }
  const raw = env.TEST_DATABASE_URL;
  if (!raw) fail('Falta TEST_DATABASE_URL (ver backend/.env.example)');
  const match = STRICT_URL.exec(raw);
  if (!match) {
    fail(
      'TEST_DATABASE_URL debe tener exactamente el formato ' +
        'postgresql://usuario:clave@localhost:PUERTO/base_test, sin parámetros ni fragmentos',
    );
  }
  const [, user, rawPassword, host, rawPort, database] = match;
  const port = Number(rawPort);
  if (port < 1 || port > 65535) fail('TEST_DATABASE_URL tiene un puerto fuera de rango');
  if (!database.endsWith('_test')) fail('El nombre de la base de pruebas debe terminar en _test');
  const password = decodePassword(rawPassword);

  // Defensa en profundidad: node-postgres debe interpretar lo mismo.
  const effective = parsePgUrl(raw);
  if (
    effective.host !== host ||
    Number(effective.port) !== port ||
    effective.database !== database ||
    effective.user !== user
  ) {
    fail('TEST_DATABASE_URL se interpreta de forma ambigua');
  }

  const devRaw = env.DATABASE_URL;
  if (!devRaw) fail('Falta DATABASE_URL: se necesita para garantizar que no es la base de pruebas');
  const dev = effectiveDevTarget(devRaw);
  // Por nombre y no por servidor: localhost, 127.0.0.1 y ::1 (o un ?host=
  // en DATABASE_URL) pueden ser el mismo servidor con otra apariencia.
  if (dev.database === database) {
    fail('TEST_DATABASE_URL apunta a la misma base que DATABASE_URL');
  }
  if (dev.user === user) {
    fail(
      'TEST_DATABASE_URL debe usar un usuario exclusivo de pruebas, distinto del de DATABASE_URL',
    );
  }

  const pgHost = host === '[::1]' ? '::1' : host;
  return Object.freeze({
    host: pgHost,
    port,
    user,
    password,
    database,
    /** Para Prisma CLI: reconstruida a partir de los campos validados. */
    url: `postgresql://${user}:${encodeURIComponent(password)}@${host}:${port}/${database}`,
  });
}

/** DATABASE_URL de administración local, solo para el aprovisionamiento. */
export function assertLocalAdminUrl(raw) {
  if (!raw) fail('Falta DATABASE_URL');
  if (!effectiveDevTarget(raw).local) fail('DATABASE_URL debe apuntar a un servidor local');
}

/** Opciones explícitas para node-postgres: sin cadena de conexión que reinterpretar. */
export function pgClientConfig(target, applicationName) {
  return {
    host: target.host,
    port: target.port,
    user: target.user,
    password: target.password,
    database: target.database,
    application_name: applicationName,
  };
}
