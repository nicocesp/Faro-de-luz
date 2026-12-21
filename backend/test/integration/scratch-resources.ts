import { randomBytes } from 'node:crypto';
import pg from 'pg';

/**
 * Recursos temporales que crean las propias pruebas con el administrador local
 * (F02-H01-A). Cada uno lleva un nombre único y una marca con el identificador
 * de esta ejecución; solo se elimina si sigue siendo el que esta ejecución
 * creó: mismo nombre, mismo propietario y misma marca. Nunca se borra un
 * recurso preexistente para "preparar" una prueba.
 */
export const RUN_ID = randomBytes(6).toString('hex');
export const RUN_MARKER = `faro-de-luz: recurso temporal de la ejecucion ${RUN_ID}`;

export interface ScratchResource {
  readonly name: string;
  readonly marker: string;
}

const DUPLICATE_DATABASE = '42P04';
const DUPLICATE_OBJECT = '42710';

function code(error: unknown): unknown {
  return error instanceof Error && 'code' in error ? error.code : undefined;
}

/** Nombre único por ejecución (y por intento), siempre terminado en _test. */
export function scratchName(prefix: string): string {
  return `${prefix}_${RUN_ID}_${randomBytes(3).toString('hex')}_test`;
}

/**
 * Crea una base nueva sin IF EXISTS ni DROP previo: si el nombre ya existe,
 * CREATE DATABASE falla (42P04) y se prueba otro nombre; la base existente no
 * se toca.
 */
export async function createScratchDatabase(
  admin: pg.Client,
  nextName: () => string,
  attempts = 3,
): Promise<ScratchResource> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const name = nextName();
    try {
      await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(name)}`);
    } catch (error) {
      if (code(error) === DUPLICATE_DATABASE) continue;
      throw error;
    }
    await admin.query(
      `COMMENT ON DATABASE ${pg.escapeIdentifier(name)} IS ${pg.escapeLiteral(RUN_MARKER)}`,
    );
    return { name, marker: RUN_MARKER };
  }
  throw new Error('No se encontró un nombre libre para la base temporal');
}

/** Elimina la base solo si su propietario y su marca son los de esta ejecución. */
export async function dropScratchDatabase(
  admin: pg.Client,
  resource: ScratchResource,
): Promise<void> {
  const { rows } = await admin.query(
    `SELECT pg_get_userbyid(datdba) = current_user AS own,
            shobj_description(oid, 'pg_database') AS marker
     FROM pg_database WHERE datname = $1`,
    [resource.name],
  );
  const row = rows[0] as { own: boolean; marker: string | null } | undefined;
  if (!row) return;
  if (!row.own || row.marker !== resource.marker) {
    throw new Error(`La base ${resource.name} no es el recurso de esta ejecución; no se elimina`);
  }
  await admin.query(`DROP DATABASE ${pg.escapeIdentifier(resource.name)} WITH (FORCE)`);
}

/** Crea un rol LOGIN nuevo (sin adoptar uno existente) con la marca indicada. */
export async function createScratchRole(
  admin: pg.Client,
  name: string,
  password: string,
  options: { marker: string; attributes?: string },
): Promise<ScratchResource> {
  try {
    await admin.query(
      `CREATE ROLE ${pg.escapeIdentifier(name)} LOGIN ${options.attributes ?? ''} ` +
        `PASSWORD ${pg.escapeLiteral(password)}`,
    );
  } catch (error) {
    if (code(error) === DUPLICATE_OBJECT) {
      throw new Error(`El rol ${name} ya existe; no se adopta`, { cause: error });
    }
    throw error;
  }
  await admin.query(
    `COMMENT ON ROLE ${pg.escapeIdentifier(name)} IS ${pg.escapeLiteral(options.marker)}`,
  );
  return { name, marker: options.marker };
}

/** Elimina el rol solo si conserva la marca con que esta ejecución lo creó. */
export async function dropScratchRole(admin: pg.Client, resource: ScratchResource): Promise<void> {
  const { rows } = await admin.query(
    `SELECT shobj_description(oid, 'pg_authid') AS marker FROM pg_roles WHERE rolname = $1`,
    [resource.name],
  );
  const row = rows[0] as { marker: string | null } | undefined;
  if (!row) return;
  if (row.marker !== resource.marker) {
    throw new Error(`El rol ${resource.name} no es el recurso de esta ejecución; no se elimina`);
  }
  await admin.query(`DROP ROLE ${pg.escapeIdentifier(resource.name)}`);
}
