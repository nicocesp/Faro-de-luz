import type { UserAccess } from '../authorization/access-repository.js';
import { sortedPermissions } from '../authorization/effective-permissions.js';
import type { UserDetail, UserSummary } from './users.dto.js';

export function toSummary(
  user: Pick<UserAccess, 'id' | 'displayName' | 'email' | 'role' | 'status' | 'updatedAt'>,
): UserSummary {
  return {
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    role: user.role,
    status: user.status,
    updatedAt: user.updatedAt.toISOString(),
  };
}

/** UserDetail del contrato: nunca incluye hash, tokens ni sesiones. */
export function toDetail(user: UserAccess): UserDetail {
  return {
    user: toSummary(user),
    overrides: [...user.overrides]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([permission, effect]) => ({ permission, effect })),
    effectivePermissions: sortedPermissions(user.effective),
  };
}

/** Resumen de acceso para auditoría (sin datos personales). */
export function accessDetails(state: { role: string; overrides: ReadonlyMap<string, string> }): {
  role: string;
  overrides: string[];
} {
  return {
    role: state.role,
    overrides: [...state.overrides].map(([code, effect]) => `${effect}:${code}`).sort(),
  };
}
