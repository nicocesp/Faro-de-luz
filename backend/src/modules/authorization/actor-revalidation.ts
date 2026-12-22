import { ApiException, ErrorCode } from '../../common/errors/api-error.js';
import type { Tx } from '../../infrastructure/persistence/db.js';
import type { AuthContext } from '../auth/auth-context.js';
import type { AccessRepository, UserAccess } from './access-repository.js';
import { forbidden } from './access-policy.js';

/** La sesión que inició la operación ya no vale (cerrada, revocada, vencida o cuenta inactiva). */
export function sessionEnded(): ApiException {
  return new ApiException(
    401,
    ErrorCode.UNAUTHENTICATED,
    'Tu sesión terminó. Vuelve a iniciar sesión.',
  );
}

/**
 * Frontera transaccional de autorización (DOC-15 §4, F03-H02).
 *
 * El guard valida la sesión al recibir la solicitud, pero entre ese momento y
 * la transacción la sesión puede cerrarse o revocarse. Esta función repite,
 * dentro de la transacción, toda la autorización del actor:
 *
 * 1. la sesión existe, pertenece al actor, no está revocada y sigue vigente
 *    en este instante, no al inicio de la solicitud (si no: 401);
 * 2. la cuenta sigue ACTIVE (si no: 401, porque desactivar revoca sus sesiones);
 * 3. los permisos efectivos actuales incluyen `permission`, si se indica (si no: 403).
 *
 * Precondición: la fila del actor ya está bloqueada con `AccessRepository.lockUsers`.
 * Orden de bloqueos: users → sessions, también en el logout y en todas las
 * revocaciones (bloquean al usuario antes). La fila de la sesión se bloquea con
 * FOR UPDATE, así que un logout o una revocación que llegue después espera a
 * que esta transacción termine: o gana la revocación (y aquí se rechaza) o
 * gana la operación (y la revocación se aplica justo después). Nunca a medias.
 */
export async function revalidateActor(
  tx: Tx,
  access: AccessRepository,
  auth: Pick<AuthContext, 'sessionId' | 'userId'>,
  permission?: string,
): Promise<UserAccess> {
  const sessions = await tx.$queryRaw<
    { user_id: string; expires_at: Date; revoked_at: Date | null }[]
  >`SELECT user_id, expires_at, revoked_at FROM sessions WHERE id = ${auth.sessionId}::uuid FOR UPDATE`;
  const session = sessions[0];
  if (
    session?.user_id !== auth.userId ||
    session.revoked_at !== null ||
    session.expires_at.getTime() <= Date.now()
  ) {
    throw sessionEnded();
  }
  const actor = await access.findAccess(auth.userId, tx);
  if (actor?.status !== 'ACTIVE') throw sessionEnded();
  if (permission !== undefined && !actor.effective.has(permission)) throw forbidden();
  return actor;
}
