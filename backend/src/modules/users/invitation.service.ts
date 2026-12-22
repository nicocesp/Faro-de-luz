import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, PrismaClient } from '../../../generated/prisma/client.js';
import { ApiException, ErrorCode } from '../../common/errors/api-error.js';
import { AccessTokenService } from '../access-tokens/access-token.service.js';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { MailDeliveryError, MailSender } from '../../infrastructure/mail/mail-sender.js';
import { invitationMail, tokenLink } from '../../infrastructure/mail/templates.js';
import { AuditAction, AuditLog } from '../audit/audit-log.js';
import { AccessPolicy, USERS_MANAGE } from '../authorization/access-policy.js';
import { AccessRepository } from '../authorization/access-repository.js';
import type { AuthContext } from '../authorization/auth-context.js';
import { revalidateActor } from '../authorization/actor-revalidation.js';
import { accessDetails, toDetail } from './user-view.js';
import { duplicateEmail, notFound } from './users.errors.js';
import type { InviteDto, UserDetail } from './users.dto.js';

/** Ruta del CMS que lee el token del fragmento y llama a /auth/invitations/accept. */
export const INVITATION_PATH = '/cms/invitacion';

function deliveryUnavailable(): ApiException {
  return new ApiException(
    503,
    ErrorCode.EXTERNAL_SERVICE_UNAVAILABLE,
    'No se pudo enviar el correo de invitación. Inténtalo de nuevo más tarde.',
  );
}

interface PendingDelivery {
  readonly tokenId: string;
  readonly token: string;
  readonly email: string;
  readonly displayName: string;
  readonly actorId: string;
  readonly userId: string;
}

/**
 * Emisión de invitaciones (RL-05, DOC-15 §4 y §9): alta INVITED sin contraseña,
 * token de un solo uso de 48 h entregado solo por correo y revalidación de la
 * autoridad del emisor. La aceptación, que es anónima, vive en
 * auth/invitation-acceptance.service.ts.
 */
@Injectable()
export class InvitationService {
  private readonly logger = new Logger('InvitationService');

  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly access: AccessRepository,
    private readonly tokens: AccessTokenService,
    private readonly audit: AuditLog,
    private readonly mail: MailSender,
  ) {}

  async invite(auth: AuthContext, input: InviteDto): Promise<UserDetail> {
    const now = new Date();
    const catalog = await this.access.loadCatalog();
    const policy = new AccessPolicy(catalog);
    const after = {
      role: input.role,
      overrides: new Map(input.overrides.map((o) => [o.permission, o.effect] as const)),
    };
    policy.validateOverrides(after, input.overrides);

    const { detail, delivery } = await this.prisma
      .$transaction(async (tx) => {
        await this.access.lockUsers(tx, [auth.userId]);
        const actor = await revalidateActor(tx, this.access, auth, USERS_MANAGE);
        policy.assertCanChange(actor, '', null, after);
        if (await tx.user.findUnique({ where: { email: input.email }, select: { id: true } })) {
          throw duplicateEmail();
        }
        const roleId = catalog.roles.get(input.role)?.id ?? '';
        const user = await tx.user.create({
          data: {
            email: input.email,
            displayName: input.displayName,
            roleId,
            status: 'INVITED',
            createdAt: now,
            updatedAt: now,
          },
          select: { id: true },
        });
        await this.access.applyOverrides(
          tx,
          catalog,
          user.id,
          new Map(),
          after.overrides,
          actor.id,
          now,
        );
        const issued = await this.tokens.issue(tx, {
          userId: user.id,
          kind: 'INVITATION',
          issuedBy: actor.id,
          now,
        });
        await this.audit.record(tx, {
          actorId: actor.id,
          action: AuditAction.USER_INVITED,
          targetType: 'user',
          targetId: user.id,
          details: accessDetails(after),
          occurredAt: now,
        });
        const created = await this.access.findAccess(user.id, tx);
        if (!created) throw new Error('Usuario recién creado no encontrado');
        return {
          detail: toDetail(created),
          delivery: {
            tokenId: issued.id,
            token: issued.token,
            email: input.email,
            displayName: input.displayName,
            actorId: actor.id,
            userId: user.id,
          },
        };
      })
      .catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw duplicateEmail();
        }
        throw error;
      });

    await this.deliver(delivery);
    return detail;
  }

  /** Reenvía: solo INVITED; revoca el token anterior aunque esté vencido. */
  async resend(auth: AuthContext, userId: string): Promise<void> {
    const now = new Date();
    const policy = new AccessPolicy(await this.access.loadCatalog());
    const delivery = await this.prisma.$transaction(async (tx) => {
      await this.access.lockUsers(tx, [auth.userId, userId]);
      const actor = await revalidateActor(tx, this.access, auth, USERS_MANAGE);
      const target = await this.access.findAccess(userId, tx);
      if (!target) throw notFound();
      policy.assertCanManage(actor, target.id, target.role);
      if (target.status !== 'INVITED') {
        throw new ApiException(
          409,
          ErrorCode.INVALID_TRANSITION,
          'La cuenta ya no está pendiente de invitación.',
        );
      }
      policy.assertCanChange(actor, target.id, null, target);
      const issued = await this.tokens.issue(tx, {
        userId: target.id,
        kind: 'INVITATION',
        issuedBy: actor.id,
        now,
      });
      await this.audit.record(tx, {
        actorId: actor.id,
        action: AuditAction.INVITATION_RESENT,
        targetType: 'user',
        targetId: target.id,
        occurredAt: now,
      });
      return {
        tokenId: issued.id,
        token: issued.token,
        email: target.email,
        displayName: target.displayName,
        actorId: actor.id,
        userId: target.id,
      };
    });
    await this.deliver(delivery);
  }

  /** Envía fuera de la transacción; si falla, anula el token de ese intento y responde 503. */
  private async deliver(pending: PendingDelivery): Promise<void> {
    const link = tokenLink(this.config.security.publicAppUrl, INVITATION_PATH, pending.token);
    try {
      await this.mail.send(
        invitationMail({
          to: pending.email,
          displayName: pending.displayName,
          link,
          tokenId: pending.tokenId,
        }),
      );
    } catch (error) {
      if (!(error instanceof MailDeliveryError)) throw error;
      const now = new Date();
      await this.prisma.$transaction(async (tx) => {
        await this.tokens.revoke(tx, pending.tokenId, now);
        await this.audit.record(tx, {
          actorId: pending.actorId,
          action: AuditAction.INVITATION_DELIVERY_FAILED,
          targetType: 'user',
          targetId: pending.userId,
          occurredAt: now,
        });
      });
      this.logger.warn(`Invitación no entregada al usuario ${pending.userId}: ${error.message}`);
      throw deliveryUnavailable();
    }
  }
}
