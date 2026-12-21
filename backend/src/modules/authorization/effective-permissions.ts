import type { PermissionEffect } from '../../../generated/prisma/client.js';

/** Excepciones individuales de un usuario: código de permiso → ALLOW/DENY. */
export type OverrideMap = ReadonlyMap<string, PermissionEffect>;

/**
 * Permisos efectivos = permisos del rol + ALLOW − DENY (DOC-15 §4, RL-04).
 * Función pura: la misma fórmula sirve para la sesión, la API y las políticas.
 */
export function effectivePermissions(
  rolePermissions: ReadonlySet<string>,
  overrides: OverrideMap,
): Set<string> {
  const result = new Set(rolePermissions);
  for (const [code, effect] of overrides) {
    if (effect === 'ALLOW') result.add(code);
    else result.delete(code);
  }
  return result;
}

/** Lista ordenada (respuestas estables y comparables en pruebas). */
export function sortedPermissions(permissions: Iterable<string>): string[] {
  return [...permissions].sort();
}
