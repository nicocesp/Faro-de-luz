import { Injectable } from '@nestjs/common';
import type { Db } from '../../infrastructure/persistence/db.js';

/** Acciones de seguridad auditadas en la Fase 03 (audit_logs.action). */
export const AuditAction = {
  OWNER_BOOTSTRAP: 'owner.bootstrap',
  LOGIN: 'auth.login',
  LOGOUT: 'auth.logout',
  PASSWORD_CHANGED: 'auth.password.changed',
  RECOVERY_COMPLETED: 'auth.recovery.completed',
  USER_INVITED: 'user.invited',
  INVITATION_RESENT: 'user.invitation.resent',
  INVITATION_DELIVERY_FAILED: 'user.invitation.delivery_failed',
  INVITATION_ACCEPTED: 'user.invitation.accepted',
  INVITATION_REVOKED: 'user.invitation.revoked',
  USER_UPDATED: 'user.updated',
  USER_DISABLED: 'user.disabled',
  USER_REACTIVATED: 'user.reactivated',
  ACCESS_CHANGED: 'user.access.changed',
} as const;
export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];

/**
 * Valores admitidos en `details`: proyección mínima por acción. Nunca
 * contraseñas, hashes, tokens, cookies, claves, correos ni cuerpos completos.
 */
type DetailValue =
  string | number | boolean | null | readonly string[] | DetailObject | readonly DetailObject[];
interface DetailObject {
  readonly [key: string]: DetailValue;
}

export interface AuditEntryInput {
  /** null ⇒ origen SYSTEM (CHECK audit_logs_actor_ck). */
  readonly actorId: string | null;
  readonly action: AuditAction;
  readonly targetType: 'user' | 'session';
  readonly targetId: string | null;
  readonly details?: DetailObject;
  readonly occurredAt: Date;
}

/** Claves prohibidas en details, como defensa adicional ante errores futuros. */
const FORBIDDEN_KEYS = /pass|hash|token|secret|cookie|key|email|csrf/i;

function assertSafeDetails(value: DetailValue, path: string): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    (value as readonly DetailValue[]).forEach((item, index) => {
      assertSafeDetails(item, `${path}[${String(index)}]`);
    });
    return;
  }
  for (const [key, child] of Object.entries(value as DetailObject)) {
    if (FORBIDDEN_KEYS.test(key))
      throw new Error(`Detalle de auditoría no permitido: ${path}.${key}`);
    assertSafeDetails(child, `${path}.${key}`);
  }
}

/**
 * Registro de auditoría. Se escribe con el mismo cliente de la transacción de
 * la mutación, de modo que la operación y su registro se confirman o revierten
 * juntos.
 */
@Injectable()
export class AuditLog {
  async record(db: Db, entry: AuditEntryInput): Promise<void> {
    if (entry.details) assertSafeDetails(entry.details, 'details');
    await db.auditLog.create({
      data: {
        actorId: entry.actorId,
        origin: entry.actorId === null ? 'SYSTEM' : 'USER',
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        occurredAt: entry.occurredAt,
        details: entry.details ?? undefined,
      },
    });
  }
}
