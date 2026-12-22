import { Inject, Injectable } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma/client.js';
import { ApiException, ErrorCode } from '../../common/errors/api-error.js';
import { AuditAction, AuditLog } from '../audit/audit-log.js';
import { AccessPolicy, USERS_MANAGE } from '../authorization/access-policy.js';
import { AccessRepository } from '../authorization/access-repository.js';
import type { AuthContext } from '../authorization/auth-context.js';
import { revalidateActor } from '../authorization/actor-revalidation.js';
import { notFound } from './invitation.service.js';
import { accessDetails, toDetail } from './user-view.js';
import type { AccessDto, UserDetail, UserPatchDto } from './users.dto.js';

/**
 * Cambios de acceso y de estado de colaboradores. Cada operación bloquea actor y
 * destinatario en orden estable, revalida la autoridad vigente del actor dentro
 * de la transacción, aplica el cambio, revoca sesiones si cambian privilegios o
 * se desactiva la cuenta, y audita en la misma transacción.
 */
@Injectable()
export class UserAccessService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    private readonly access: AccessRepository,
    private readonly audit: AuditLog,
  ) {}

  async replaceAccess(auth: AuthContext, userId: string, input: AccessDto): Promise<UserDetail> {
    const now = new Date();
    const catalog = await this.access.loadCatalog();
    const policy = new AccessPolicy(catalog);
    const after = {
      role: input.role,
      overrides: new Map(input.overrides.map((o) => [o.permission, o.effect] as const)),
    };
    policy.validateOverrides(after, input.overrides);

    return this.prisma.$transaction(async (tx) => {
      await this.access.lockUsers(tx, [auth.userId, userId]);
      const actor = await revalidateActor(tx, this.access, auth, USERS_MANAGE);
      const target = await this.access.findAccess(userId, tx);
      if (!target) throw notFound();
      policy.assertCanChange(actor, target.id, target, after);

      const changed = policy.privilegesChanged(target, after);
      const roleId = catalog.roles.get(after.role)?.id ?? '';
      await tx.user.update({ where: { id: target.id }, data: { roleId, updatedAt: now } });
      await this.access.applyOverrides(
        tx,
        catalog,
        target.id,
        target.overrides,
        after.overrides,
        actor.id,
        now,
      );
      const sessionsRevoked = changed ? await this.access.revokeSessions(tx, target.id, now) : 0;
      await this.audit.record(tx, {
        actorId: actor.id,
        action: AuditAction.ACCESS_CHANGED,
        targetType: 'user',
        targetId: target.id,
        details: { before: accessDetails(target), after: accessDetails(after), sessionsRevoked },
        occurredAt: now,
      });
      const updated = await this.access.findAccess(target.id, tx);
      if (!updated) throw notFound();
      return toDetail(updated);
    });
  }

  async update(auth: AuthContext, userId: string, input: UserPatchDto): Promise<UserDetail> {
    const now = new Date();
    const policy = new AccessPolicy(await this.access.loadCatalog());

    return this.prisma.$transaction(async (tx) => {
      await this.access.lockUsers(tx, [auth.userId, userId]);
      const actor = await revalidateActor(tx, this.access, auth, USERS_MANAGE);
      const target = await this.access.findAccess(userId, tx);
      if (!target) throw notFound();
      policy.assertCanManage(actor, target.id, target.role);

      const renamed = input.displayName !== undefined && input.displayName !== target.displayName;
      let status = target.status;
      let action: AuditAction | null = null;
      let sessionsRevoked = 0;

      if (input.status === 'DISABLED' && target.status !== 'DISABLED') {
        status = 'DISABLED';
        action = AuditAction.USER_DISABLED;
        sessionsRevoked = await this.access.revokeSessions(tx, target.id, now);
        await this.access.revokeOpenTokens(tx, target.id, now);
      } else if (input.status === 'ACTIVE' && target.status !== 'ACTIVE') {
        if (target.status === 'INVITED' || !target.hasPassword) {
          throw new ApiException(
            409,
            ErrorCode.INVALID_TRANSITION,
            'La cuenta debe activarse con su invitación; no se puede habilitar directamente.',
          );
        }
        // Reactivar devuelve todos sus permisos efectivos: deben estar al alcance del actor.
        policy.assertCanChange(actor, target.id, null, target);
        status = 'ACTIVE';
        action = AuditAction.USER_REACTIVATED;
      }

      if (renamed || action) {
        await tx.user.update({
          where: { id: target.id },
          data: { status, updatedAt: now, ...(renamed ? { displayName: input.displayName } : {}) },
        });
      }
      if (renamed) {
        await this.audit.record(tx, {
          actorId: actor.id,
          action: AuditAction.USER_UPDATED,
          targetType: 'user',
          targetId: target.id,
          details: { fields: ['displayName'] },
          occurredAt: now,
        });
      }
      if (action) {
        await this.audit.record(tx, {
          actorId: actor.id,
          action,
          targetType: 'user',
          targetId: target.id,
          details: { sessionsRevoked },
          occurredAt: now,
        });
      }
      const updated = await this.access.findAccess(target.id, tx);
      if (!updated) throw notFound();
      return toDetail(updated);
    });
  }
}
