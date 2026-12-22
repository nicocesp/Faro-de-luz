import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma/client.js';
import { ApiException, ErrorCode } from '../../common/errors/api-error.js';
import { AccessTokenService } from '../../common/security/access-token.service.js';
import { AttemptLimiter } from '../../common/security/attempt-limiter.js';
import { PasswordHasher } from '../../common/security/password-hasher.js';
import { sha256Hex } from '../../common/security/secret-token.js';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { MailSender } from '../../infrastructure/mail/mail-sender.js';
import { recoveryMail, tokenLink } from '../../infrastructure/mail/templates.js';
import { AuditAction, AuditLog } from '../audit/audit-log.js';
import { AccessRepository } from '../authorization/access-repository.js';

/** Ruta del CMS que lee el token del fragmento y llama a /auth/recovery/complete. */
export const RECOVERY_PATH = '/cms/recuperar/nueva';

/**
 * Recuperación de contraseña (RL-05, CU-33).
 *
 * Solicitud: la respuesta 202 se da siempre y de inmediato; la búsqueda de la
 * cuenta, la emisión del token y el envío ocurren después, en segundo plano,
 * así ni el contenido ni el tiempo de la respuesta dependen de que la cuenta
 * exista, esté habilitada o de que el proveedor de correo falle. Solo cuentas
 * ACTIVE reciben token (nunca INVITED ni DISABLED).
 *
 * Restablecimiento: consume el token, cambia el hash y revoca todas las
 * sesiones y los demás enlaces de recuperación pendientes en una transacción;
 * nunca cambia estado, rol ni permisos.
 */
@Injectable()
export class RecoveryService implements OnApplicationShutdown {
  private readonly logger = new Logger('RecoveryService');
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly access: AccessRepository,
    private readonly tokens: AccessTokenService,
    private readonly hasher: PasswordHasher,
    private readonly limiter: AttemptLimiter,
    private readonly audit: AuditLog,
    private readonly mail: MailSender,
  ) {}

  /** Aplica el límite y agenda el proceso; nunca revela el resultado. */
  request(email: string, ip: string): void {
    this.limiter.consume([`recovery:ip:${ip}`, `recovery:account:${email}`]);
    const task = this.process(email)
      .catch((error: unknown) => {
        this.logger.error(
          `Recuperación no procesada: ${error instanceof Error ? error.name : 'error'}`,
        );
      })
      .finally(() => this.inFlight.delete(task));
    this.inFlight.add(task);
  }

  /** Espera a que terminen las solicitudes en curso (apagado ordenado y pruebas). */
  async settled(): Promise<void> {
    await Promise.all([...this.inFlight]);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.settled();
  }

  async complete(token: string, password: string, ip: string): Promise<void> {
    this.limiter.consume([`token:ip:${ip}`]);
    const passwordHash = await this.hasher.hash(password);
    const now = new Date();
    const done = await this.prisma.$transaction(async (tx) => {
      const peek = await tx.accessToken.findUnique({
        where: { tokenHash: sha256Hex(token) },
        select: { userId: true },
      });
      if (!peek) return false;
      await this.access.lockUsers(tx, [peek.userId]);
      const locked = await this.tokens.lockUsable(tx, token, 'RECOVERY', now);
      if (locked?.userId !== peek.userId) return false;
      const user = await tx.user.findUnique({
        where: { id: locked.userId },
        select: { status: true },
      });
      if (user?.status !== 'ACTIVE') {
        await this.tokens.revoke(tx, locked.id, now);
        return false;
      }
      await tx.user.update({
        where: { id: locked.userId },
        data: { passwordHash, updatedAt: now },
      });
      await this.tokens.consume(tx, locked.id, now);
      const sessionsRevoked = await this.access.revokeSessions(tx, locked.userId, now);
      const recoveryLinksRevoked = await this.access.revokeOpenTokens(
        tx,
        locked.userId,
        now,
        'RECOVERY',
      );
      await this.audit.record(tx, {
        actorId: locked.userId,
        action: AuditAction.RECOVERY_COMPLETED,
        targetType: 'user',
        targetId: locked.userId,
        details: { sessionsRevoked, recoveryLinksRevoked },
        occurredAt: now,
      });
      return true;
    });
    if (!done) {
      throw new ApiException(
        422,
        ErrorCode.INVALID_TOKEN,
        'El enlace no es válido o ya venció. Solicita uno nuevo.',
      );
    }
  }

  private async process(email: string): Promise<void> {
    const now = new Date();
    const pending = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { email }, select: { id: true } });
      if (!user) return null;
      await this.access.lockUsers(tx, [user.id]);
      const current = await tx.user.findUnique({
        where: { id: user.id },
        select: { status: true, displayName: true, email: true },
      });
      if (current?.status !== 'ACTIVE') return null;
      const issued = await this.tokens.issue(tx, {
        userId: user.id,
        kind: 'RECOVERY',
        issuedBy: null,
        now,
      });
      return { ...issued, userId: user.id, displayName: current.displayName, email: current.email };
    });
    if (!pending) return;

    const link = tokenLink(this.config.security.publicAppUrl, RECOVERY_PATH, pending.token);
    try {
      await this.mail.send(
        recoveryMail({
          to: pending.email,
          displayName: pending.displayName,
          link,
          tokenId: pending.id,
        }),
      );
    } catch (error) {
      // El token de un envío fallido no se puede usar: se anula. Sin correo ni token en el registro.
      await this.tokens.revoke(this.prisma, pending.id, new Date());
      this.logger.warn(
        `Correo de recuperación no entregado al usuario ${pending.userId}: ${error instanceof Error ? error.message : 'error'}`,
      );
    }
  }
}
