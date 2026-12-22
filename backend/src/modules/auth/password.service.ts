import { Inject, Injectable } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma/client.js';
import { ApiException, ErrorCode } from '../../common/errors/api-error.js';
import { AttemptLimiter } from '../../common/security/attempt-limiter.js';
import { PasswordHasher } from '../../common/security/password-hasher.js';
import { AuditAction, AuditLog } from '../audit/audit-log.js';
import { AccessRepository } from '../authorization/access-repository.js';
import { revalidateActor } from '../authorization/actor-revalidation.js';
import type { AuthContext } from '../authorization/auth-context.js';

function rejected(field: string, message: string): ApiException {
  return new ApiException(422, ErrorCode.VALIDATION_FAILED, message, [
    { field, code: 'VALIDATION_FAILED', message },
  ]);
}

/**
 * Cambio de contraseña autenticado (DOC-15 §4, API-T23): verifica la actual,
 * exige una nueva distinta y, en una sola transacción, cambia el hash, revoca
 * todas las sesiones (incluida la actual) y los enlaces de recuperación
 * pendientes (F03-H01), y lo audita. Dentro de la transacción se revalida la
 * sesión que pidió el cambio (F03-H02). Una contraseña actual errónea responde
 * 422, no 401, para que el CMS no la confunda con una sesión vencida.
 */
@Injectable()
export class PasswordService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    private readonly hasher: PasswordHasher,
    private readonly limiter: AttemptLimiter,
    private readonly access: AccessRepository,
    private readonly audit: AuditLog,
  ) {}

  async change(
    auth: AuthContext,
    currentPassword: string,
    newPassword: string,
    ip: string,
  ): Promise<void> {
    this.limiter.consume([`password:user:${auth.userId}`, `password:ip:${ip}`]);
    const user = await this.prisma.user.findUnique({
      where: { id: auth.userId },
      select: { passwordHash: true },
    });
    const storedHash = user?.passwordHash;
    if (!storedHash || !(await this.hasher.verify(storedHash, currentPassword))) {
      throw rejected('currentPassword', 'La contraseña actual no es correcta.');
    }
    if (currentPassword === newPassword) {
      throw rejected('newPassword', 'La contraseña nueva debe ser distinta de la actual.');
    }
    const newHash = await this.hasher.hash(newPassword);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.access.lockUsers(tx, [auth.userId]);
      await revalidateActor(tx, this.access, auth);
      const current = await tx.user.findUnique({
        where: { id: auth.userId },
        select: { status: true, passwordHash: true },
      });
      if (current?.status !== 'ACTIVE' || current.passwordHash !== storedHash) {
        throw rejected(
          'currentPassword',
          'La contraseña cambió mientras tanto. Vuelve a iniciar sesión.',
        );
      }
      await tx.user.update({
        where: { id: auth.userId },
        data: { passwordHash: newHash, updatedAt: now },
      });
      const sessionsRevoked = await this.access.revokeSessions(tx, auth.userId, now);
      // Un enlace de recuperación emitido antes del cambio ya no debe servir.
      const recoveryLinksRevoked = await this.access.revokeOpenTokens(
        tx,
        auth.userId,
        now,
        'RECOVERY',
      );
      await this.audit.record(tx, {
        actorId: auth.userId,
        action: AuditAction.PASSWORD_CHANGED,
        targetType: 'user',
        targetId: auth.userId,
        details: { sessionsRevoked, recoveryLinksRevoked },
        occurredAt: now,
      });
    });
    this.limiter.reset(`password:user:${auth.userId}`);
  }
}
