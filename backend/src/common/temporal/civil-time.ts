/**
 * Frontera civil PostgreSQL date / time(0) <-> Prisma Date.
 * No usar estas funciones con timestamptz: los instantes son otra semántica.
 * Sin dependencias NestJS, para importar desde DTO/servicio en el monolito.
 *
 * Origen: docs/vigente/03_datos/paquete-bd-v0.3/src/common/temporal/civil-time.ts.
 * Solo se aplicó el formato Prettier del repositorio; la lógica es idéntica.
 */
function requireValidDate(value: Date): void {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new RangeError('Fecha inválida');
  }
}

export function civilDateToPrisma(value: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) throw new RangeError('Fecha civil requerida: YYYY-MM-DD');
  const y = Number(m[1]),
    month = Number(m[2]),
    day = Number(m[3]);
  if (y < 1 || month < 1 || month > 12 || day < 1 || day > 31) {
    throw new RangeError('Fecha civil fuera de rango');
  }
  // Evita la corrección 1900 de Date.UTC para años 1..99.
  const d = new Date(0);
  d.setUTCFullYear(y, month - 1, day);
  d.setUTCHours(0, 0, 0, 0);
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    throw new RangeError('Fecha civil inexistente');
  }
  return d;
}

export function prismaToCivilDate(value: Date): string {
  requireValidDate(value);
  const y = value.getUTCFullYear();
  if (
    y < 1 ||
    y > 9999 ||
    value.getUTCHours() ||
    value.getUTCMinutes() ||
    value.getUTCSeconds() ||
    value.getUTCMilliseconds()
  ) {
    throw new RangeError('Se esperaba un date UTC a medianoche, no un instante');
  }
  return value.toISOString().slice(0, 10);
}

export function localTimeToPrisma(value: string): Date {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!m) throw new RangeError('Hora local requerida: HH:mm[:ss]');
  const h = Number(m[1]),
    minutes = Number(m[2]),
    seconds = Number(m[3] ?? '0');
  if (h > 23 || minutes > 59 || seconds > 59) throw new RangeError('Hora fuera de rango');
  return new Date(Date.UTC(1970, 0, 1, h, minutes, seconds));
}

export function prismaToLocalTime(value: Date): string {
  requireValidDate(value);
  if (
    value.getUTCFullYear() !== 1970 ||
    value.getUTCMonth() !== 0 ||
    value.getUTCDate() !== 1 ||
    value.getUTCMilliseconds()
  ) {
    throw new RangeError('Se esperaba time(0) anclado en 1970-01-01 UTC');
  }
  return value.toISOString().slice(11, 19);
}
