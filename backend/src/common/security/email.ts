/**
 * Normalización de correo usada en login, invitación, recuperación y bootstrap.
 * Coincide con el CHECK users_email_normalized_ck (lower(btrim(email))). Solo se
 * admiten direcciones ASCII, de modo que la conversión a minúsculas de JavaScript
 * y la de PostgreSQL no puedan diferir.
 */
export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

const EMAIL_PATTERN =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Correo ya normalizado con formato válido y longitud del contrato (≤254). */
export function isValidNormalizedEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_PATTERN.test(value);
}
