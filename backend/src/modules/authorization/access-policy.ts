import type { PermissionEffect, RoleCode } from '../../../generated/prisma/client.js';
import { ApiException, ErrorCode } from '../../common/errors/api-error.js';
import {
  catalogPermission,
  type PermissionCatalog,
  rolePermissionsOf,
} from './access-repository.js';
import { effectivePermissions, type OverrideMap } from './effective-permissions.js';

/** Permiso que habilita la gestión de colaboradores (RL-04). */
export const USERS_MANAGE = 'users.manage';

/** Acceso propuesto o vigente de un destinatario. */
export interface AccessState {
  readonly role: RoleCode;
  readonly overrides: OverrideMap;
}

/** Actor que intenta el cambio, con sus permisos efectivos vigentes. */
export interface Actor {
  readonly id: string;
  readonly role: RoleCode;
  readonly effective: ReadonlySet<string>;
}

export function forbidden(message = 'No tienes permiso para esta acción.'): ApiException {
  return new ApiException(403, ErrorCode.FORBIDDEN, message);
}

function invalid(field: string, message: string): ApiException {
  return new ApiException(422, ErrorCode.VALIDATION_FAILED, message, [
    { field, code: 'VALIDATION_FAILED', message },
  ]);
}

/**
 * Policy Object de delegación (RL-04, RL-05, DOC-15 §4). Centraliza quién puede
 * administrar a quién y qué capacidades puede conceder o quitar, a partir del
 * catálogo persistido (permissions.delegable y role_permissions), sin una
 * matriz paralela en el código:
 *
 * - Nadie se gestiona a sí mismo ni gestiona al OWNER; no se asigna OWNER.
 * - OWNER gestiona ADMIN y EDITOR. Puede conceder (ALLOW) capacidades delegables
 *   y las seis `*.approve`; nunca las reservadas no delegables (users.manage,
 *   audit.read, youtube.manage), y puede restringir (DENY) cualquier permiso base.
 * - Cualquier otro actor con users.manage (ADMIN) solo gestiona EDITOR y solo
 *   puede cambiar permisos efectivos que sean delegables y que él mismo posea.
 *   Se valida el delta efectivo completo (altas, bajas y retirada de DENY) y
 *   también cada excepción añadida, retirada o invertida, aunque no cambie el
 *   resultado.
 */
export class AccessPolicy {
  constructor(private readonly catalog: PermissionCatalog) {}

  effectiveOf(state: AccessState): Set<string> {
    return effectivePermissions(rolePermissionsOf(this.catalog, state.role), state.overrides);
  }

  /** Excepciones bien formadas y no redundantes respecto del rol propuesto. */
  validateOverrides(
    state: AccessState,
    raw: readonly { permission: string; effect: PermissionEffect }[],
  ): void {
    const seen = new Set<string>();
    const base = rolePermissionsOf(this.catalog, state.role);
    raw.forEach(({ permission, effect }, index) => {
      const field = `overrides[${String(index)}]`;
      if (!this.catalog.permissions.has(permission)) {
        throw new ApiException(
          400,
          ErrorCode.INVALID_REQUEST,
          'La solicitud contiene datos no válidos.',
          [{ field: `${field}.permission`, code: 'IS_IN', message: 'Permiso desconocido.' }],
        );
      }
      if (seen.has(permission)) throw invalid(field, 'Cada permiso solo puede aparecer una vez.');
      seen.add(permission);
      if (effect === 'ALLOW' && base.has(permission)) {
        throw invalid(field, 'El rol ya incluye este permiso; no hace falta concederlo.');
      }
      if (effect === 'DENY' && !base.has(permission)) {
        throw invalid(field, 'El rol no incluye este permiso; no hace falta restringirlo.');
      }
    });
  }

  /** Lanza 403 si el actor no puede administrar a ese destinatario. */
  assertCanManage(actor: Actor, targetId: string, targetRole: RoleCode | null): void {
    if (!actor.effective.has(USERS_MANAGE)) throw forbidden();
    if (actor.id === targetId) throw forbidden('No puedes modificar tu propia cuenta desde aquí.');
    if (targetRole === 'OWNER') throw forbidden('La cuenta del propietario está protegida.');
    if (actor.role !== 'OWNER' && targetRole !== null && targetRole !== 'EDITOR') {
      throw forbidden('Solo puedes administrar cuentas con rol Editor.');
    }
  }

  /**
   * Valida un cambio de acceso completo. `before` es null en una invitación (o
   * al revalidarla): entonces todo el acceso inicial cuenta como concedido.
   */
  assertCanChange(
    actor: Actor,
    targetId: string,
    before: AccessState | null,
    after: AccessState,
  ): void {
    this.assertCanManage(actor, targetId, before?.role ?? null);
    if ((after.role as string) === 'OWNER') {
      throw forbidden('El rol de propietario no se asigna desde el CMS.');
    }

    if (actor.role === 'OWNER') {
      for (const [code, effect] of after.overrides) {
        const unchanged = before?.overrides.get(code) === effect;
        if (effect === 'ALLOW' && !unchanged && !this.ownerCanGrant(code)) {
          throw forbidden(`La capacidad ${code} está reservada y no se puede conceder.`);
        }
      }
      return;
    }

    if (after.role !== 'EDITOR') throw forbidden('Solo puedes asignar el rol Editor.');
    for (const code of this.changedPermissions(before, after)) {
      const permission = catalogPermission(this.catalog, code);
      if (!permission.delegable || !actor.effective.has(code)) {
        throw forbidden(`No puedes conceder ni retirar la capacidad ${code}.`);
      }
    }
  }

  /** ¿Cambió algo que obligue a revocar sesiones del destinatario? */
  privilegesChanged(before: AccessState, after: AccessState): boolean {
    if (before.role !== after.role) return true;
    const a = this.effectiveOf(before);
    const b = this.effectiveOf(after);
    return a.size !== b.size || [...a].some((code) => !b.has(code));
  }

  private ownerCanGrant(code: string): boolean {
    return catalogPermission(this.catalog, code).delegable || code.endsWith('.approve');
  }

  /** Permisos efectivos que cambian (y, en cambios, los de cada excepción tocada). */
  private changedPermissions(before: AccessState | null, after: AccessState): Set<string> {
    const previous = before ? this.effectiveOf(before) : new Set<string>();
    const next = this.effectiveOf(after);
    const changed = new Set<string>();
    for (const code of previous) if (!next.has(code)) changed.add(code);
    for (const code of next) if (!previous.has(code)) changed.add(code);
    // En una invitación basta con el acceso efectivo inicial (RL-05). En un
    // cambio también cuenta cada excepción tocada, aunque el resultado no cambie.
    if (before === null) return changed;
    const codes = new Set([...before.overrides.keys(), ...after.overrides.keys()]);
    for (const code of codes) {
      if (before.overrides.get(code) !== after.overrides.get(code)) changed.add(code);
    }
    return changed;
  }
}
