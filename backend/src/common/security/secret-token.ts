import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Bytes de entropía de sesiones, invitaciones y recuperaciones (256 bits). */
const TOKEN_BYTES = 32;

/** Secreto opaco de un solo propietario: se entrega al cliente y nunca se guarda. */
export function generateSecretToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

/** Huella SHA-256 en hexadecimal (64 caracteres), lo único que se persiste. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Comparación en tiempo constante de dos textos (sin cortocircuito por longitud). */
export function safeEqual(a: string, b: string): boolean {
  const left = createHash('sha256').update(a, 'utf8').digest();
  const right = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(left, right) && a.length === b.length;
}
