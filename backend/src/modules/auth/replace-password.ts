import type { Tx } from '../../infrastructure/persistence/db.js';
import type { AccessRepository } from '../authorization/access-repository.js';

export interface RevokedCredentials {
  readonly sessionsRevoked: number;
  readonly recoveryLinksRevoked: number;
}

/**
 * Regla de seguridad F03-H01, en un solo lugar: cambiar el hash de la
 * contraseña revoca, en la misma transacción, todas las sesiones y los enlaces
 * de recuperación pendientes. La usan el cambio autenticado y la recuperación.
 *
 * Precondición: la fila del usuario ya está bloqueada con `lockUsers`.
 */
export async function replacePassword(
  tx: Tx,
  access: AccessRepository,
  userId: string,
  passwordHash: string,
  now: Date,
): Promise<RevokedCredentials> {
  await tx.user.update({ where: { id: userId }, data: { passwordHash, updatedAt: now } });
  const sessionsRevoked = await access.revokeSessions(tx, userId, now);
  const recoveryLinksRevoked = await access.revokeOpenTokens(tx, userId, now, 'RECOVERY');
  return { sessionsRevoked, recoveryLinksRevoked };
}
