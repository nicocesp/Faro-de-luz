/** Vida fija de la sesión (DOC-15 §4): 8 horas, sin renovación. */
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

/**
 * Cookie de sesión del contrato: prefijo __Host- (obliga a Secure, Path=/ y sin
 * Domain), HttpOnly y SameSite=Lax. No se relajan sus atributos en desarrollo:
 * los navegadores tratan http://localhost como contexto seguro.
 */
export const SESSION_COOKIE = '__Host-faro_session';

const ATTRIBUTES = 'Path=/; Secure; HttpOnly; SameSite=Lax';
/** Formato de generateSecretToken(): 32 bytes en base64url. */
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Max-Age=${String(SESSION_TTL_MS / 1000)}; ${ATTRIBUTES}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Max-Age=0; ${ATTRIBUTES}`;
}

/** Extrae el secreto de sesión de la cabecera Cookie; ignora valores con otro formato. */
export function readSessionToken(cookieHeader: string | undefined): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(separator + 1).trim();
    return TOKEN_FORMAT.test(value) ? value : undefined;
  }
  return undefined;
}
