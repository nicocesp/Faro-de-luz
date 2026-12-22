import { Inject, Injectable } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma/client.js';
import { generateSecretToken, sha256Hex } from '../../common/security/secret-token.js';
import type { Db } from '../../infrastructure/persistence/db.js';
import { AuditAction, AuditLog } from '../audit/audit-log.js';
import { AccessRepository } from '../authorization/access-repository.js';
import type { AuthContext } from '../authorization/auth-context.js';
import { SESSION_TTL_MS } from './session-cookie.js';

export interface IssuedSession {
  readonly token: string;
  readonly sessionId: string;
  readonly expiresAt: Date;
}

/**
 * Sesiones opacas sobre la tabla `sessions`: solo se guarda la huella SHA-256
 * del secreto aleatorio; el secreto viaja únicamente en la cookie. Vida fija de
 * 8 horas, sin renovación ni refresh token.
 */
@Injectable()
export class SessionService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    private readonly access: AccessRepository,
    private readonly audit: AuditLog,
  ) {}

  async issue(db: Db, userId: string, now: Date): Promise<IssuedSession> {
    const token = generateSecretToken();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    const session = await db.session.create({
      data: { userId, tokenHash: sha256Hex(token), createdAt: now, expiresAt },
      select: { id: true },
    });
    return { token, sessionId: session.id, expiresAt };
  }

  /**
   * Valida existencia, vigencia, revocación y estado ACTIVE del usuario y
   * calcula sus permisos efectivos actuales. null ⇒ 401.
   */
  async resolve(token: string, now: Date): Promise<AuthContext | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: sha256Hex(token) },
      select: { id: true, userId: true, expiresAt: true, revokedAt: true },
    });
    if (session?.revokedAt !== null || session.expiresAt <= now) return null;
    const user = await this.access.findAccess(session.userId);
    if (user?.status !== 'ACTIVE') return null;
    return {
      sessionId: session.id,
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      permissions: user.effective,
      expiresAt: session.expiresAt,
    };
  }

  /**
   * Cierre de sesión: revoca la sesión actual y lo audita en la misma transacción.
   * Bloquea antes la fila del usuario (orden users → sessions, el mismo de
   * `revalidateActor`): así no se interbloquea con una operación en curso y
   * queda serializado con ella.
   */
  async end(auth: Pick<AuthContext, 'sessionId' | 'userId'>, now: Date): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.access.lockUsers(tx, [auth.userId]);
      await tx.session.updateMany({
        where: { id: auth.sessionId, revokedAt: null },
        data: { revokedAt: now },
      });
      await this.audit.record(tx, {
        actorId: auth.userId,
        action: AuditAction.LOGOUT,
        targetType: 'session',
        targetId: auth.sessionId,
        occurredAt: now,
      });
    });
  }
}
