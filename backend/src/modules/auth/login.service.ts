import { Inject, Injectable } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma/client.js';
import { ApiException, ErrorCode } from '../../common/errors/api-error.js';
import { AttemptLimiter } from '../../common/security/attempt-limiter.js';
import { PasswordHasher } from '../../common/security/password-hasher.js';
import { AuditAction, AuditLog } from '../audit/audit-log.js';
import { AccessRepository, type UserAccess } from '../authorization/access-repository.js';
import { type IssuedSession, SessionService } from './session.service.js';

export function invalidCredentials(): ApiException {
  return new ApiException(401, ErrorCode.INVALID_CREDENTIALS, 'Correo o contraseña incorrectos.');
}

/**
 * Inicio de sesión (RN-01–07). Mismo 401 genérico para cuenta inexistente,
 * contraseña errónea, INVITED o DISABLED; las cuentas sin hash consumen una
 * verificación de relleno para que el tiempo no delate su existencia.
 */
@Injectable()
export class LoginService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    private readonly hasher: PasswordHasher,
    private readonly limiter: AttemptLimiter,
    private readonly sessions: SessionService,
    private readonly access: AccessRepository,
    private readonly audit: AuditLog,
  ) {}

  async login(
    email: string,
    password: string,
    ip: string,
  ): Promise<IssuedSession & { user: UserAccess }> {
    const accountKey = `login:account:${email}`;
    this.limiter.consume([`login:ip:${ip}`, accountKey]);

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, status: true, passwordHash: true },
    });
    if (!user?.passwordHash) {
      await this.hasher.verifyDummy(password);
      throw invalidCredentials();
    }
    const valid = await this.hasher.verify(user.passwordHash, password);
    if (!valid || user.status !== 'ACTIVE') throw invalidCredentials();
    const verifiedHash = user.passwordHash;
    const rehash = this.hasher.needsRehash(verifiedHash) ? await this.hasher.hash(password) : null;

    const now = new Date();
    const session = await this.prisma.$transaction(async (tx) => {
      // Si mientras se verificaba cambió la contraseña o el estado, no se abre sesión.
      await this.access.lockUsers(tx, [user.id]);
      const current = await tx.user.findUnique({
        where: { id: user.id },
        select: { status: true, passwordHash: true },
      });
      if (current?.status !== 'ACTIVE' || current.passwordHash !== verifiedHash)
        throw invalidCredentials();
      if (rehash) await tx.user.update({ where: { id: user.id }, data: { passwordHash: rehash } });
      const issued = await this.sessions.issue(tx, user.id, now);
      await this.audit.record(tx, {
        actorId: user.id,
        action: AuditAction.LOGIN,
        targetType: 'session',
        targetId: issued.sessionId,
        occurredAt: now,
      });
      return issued;
    });
    this.limiter.reset(accountKey);
    const access = await this.access.findAccess(user.id);
    if (!access) throw new Error('Usuario de la sesión no encontrado');
    return { ...session, user: access };
  }
}
