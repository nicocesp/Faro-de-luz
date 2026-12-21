import type { Tx } from '../../infrastructure/persistence/db.js';
import type { AccessRepository, UserAccess } from '../authorization/access-repository.js';
import { forbidden } from '../authorization/access-policy.js';

/**
 * Relee al actor dentro de la transacción, ya bloqueado: si fue desactivado o
 * perdió permisos mientras tanto, la operación se rechaza (RL-04/RL-05).
 */
export async function reloadActiveActor(
  tx: Tx,
  access: AccessRepository,
  actorId: string,
): Promise<UserAccess> {
  const actor = await access.findAccess(actorId, tx);
  if (actor?.status !== 'ACTIVE') throw forbidden();
  return actor;
}
