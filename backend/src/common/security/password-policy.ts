/** Límites de OpenAPI v0.3 (LoginInput, TokenPasswordInput, ChangePasswordInput). */
export const PASSWORD_LIMITS = {
  newMin: 12,
  max: 128,
  loginMin: 1,
} as const;

/**
 * Longitud en caracteres Unicode (puntos de código), que es como JSON Schema
 * cuenta minLength/maxLength. La contraseña nunca se recorta ni se transforma.
 */
export function passwordLength(value: string): number {
  return value.match(/./gsu)?.length ?? 0;
}

export function isAcceptableNewPassword(value: string): boolean {
  const length = passwordLength(value);
  return length >= PASSWORD_LIMITS.newMin && length <= PASSWORD_LIMITS.max;
}
