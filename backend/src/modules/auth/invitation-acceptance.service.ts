import { Inject, Injectable } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma/client.js';
import { ApiException, ErrorCode } from '../../common/errors/api-error.js';
import { AttemptLimiter } from '../../common/security/attempt-limiter.js';
import { PasswordHasher } from '../../common/security/password-hasher.js';
import { sha256Hex } from '../../common/security/secret-token.js';
import { AccessTokenService } from '../access-tokens/access-token.service.js';
import { AuditAction, AuditLog } from '../audit/audit-log.js';
import { AccessPolicy } from '../authorization/access-policy.js';
import { AccessRepository } from '../authorization/access-repository.js';

/**
 * Aceptación de una invitación (POST /auth/invitations/accept). Es anónima:
 * la autoridad la dan el token y el emisor, que se revalida al aceptar.
 */
@Injectable()
export class InvitationAcceptanceService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    private readonly access: AccessRepository,
    private readonly tokens: AccessTokenService,
    private readonly hasher: PasswordHasher,
    private readonly limiter: AttemptLimiter,
    private readonly audit: AuditLog,
  ) {}

  /**
   * Acepta una invitación: valida token, destinatario INVITED, emisor ACTIVE y
   * su autoridad actual sobre el acceso del destinatario; activa la cuenta y
   * consume el token en la misma transacción. Orden de bloqueo: usuarios y
   * luego token, igual que el resto de operaciones (sin interbloqueos).
   */
  async accept(token: string, password: string, ip: string): Promise<void> {
    this.limiter.consume([`token:ip:${ip}`]);
    const passwordHash = await this.hasher.hash(password);
    const now = new Date();
    const policy = new AccessPolicy(await this.access.loadCatalog());
    const accepted = await this.prisma.$transaction(async (tx) => {
      const peek = await tx.accessToken.findUnique({
        where: { tokenHash: sha256Hex(token) },
        select: { userId: true, issuedBy: true },
      });
      if (!peek?.issuedBy) return false;
      await this.access.lockUsers(tx, [peek.userId, peek.issuedBy]);
      const locked = await this.tokens.lockUsable(tx, token, 'INVITATION', now);
      if (locked?.userId !== peek.userId || locked.issuedBy !== peek.issuedBy) return false;

      const target = await this.access.findAccess(locked.userId, tx);
      const issuer = await this.access.findAccess(peek.issuedBy, tx);
      if (
        target?.status !== 'INVITED' ||
        issuer?.status !== 'ACTIVE' ||
        !isAllowed(() => {
          policy.assertCanChange(issuer, target.id, null, target);
        })
      ) {
        // La invitación ya no es válida: se anula para que no pueda reintentarse.
        await this.tokens.revoke(tx, locked.id, now);
        await this.audit.record(tx, {
          actorId: null,
          action: AuditAction.INVITATION_REVOKED,
          targetType: 'user',
          targetId: locked.userId,
          details: { reason: 'emisor-o-destinatario-no-autorizado' },
          occurredAt: now,
        });
        return false;
      }
      await tx.user.update({
        where: { id: target.id },
        data: { status: 'ACTIVE', passwordHash, updatedAt: now },
      });
      await this.tokens.consume(tx, locked.id, now);
      await this.audit.record(tx, {
        actorId: target.id,
        action: AuditAction.INVITATION_ACCEPTED,
        targetType: 'user',
        targetId: target.id,
        details: { issuedBy: peek.issuedBy },
        occurredAt: now,
      });
      return true;
    });
    if (!accepted) throw invalidToken();
  }
}

function isAllowed(check: () => void): boolean {
  try {
    check();
    return true;
  } catch {
    return false;
  }
}

function invalidToken(): ApiException {
  return new ApiException(
    422,
    ErrorCode.INVALID_TOKEN,
    'El enlace no es válido o ya venció. Pide una invitación nueva.',
  );
}
