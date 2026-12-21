import { Inject, Injectable } from '@nestjs/common';
import {
  Prisma,
  type PermissionEffect,
  PrismaClient,
  type RoleCode,
  type UserStatus,
} from '../../../generated/prisma/client.js';
import type { Db, Tx } from '../../infrastructure/persistence/db.js';
import { effectivePermissions, type OverrideMap } from './effective-permissions.js';

export interface CatalogPermission {
  readonly id: string;
  readonly code: string;
  readonly description: string;
  readonly delegable: boolean;
}

/** Catálogo persistido (seed v0.4): la única fuente de roles y permisos. */
export interface PermissionCatalog {
  readonly permissions: ReadonlyMap<string, CatalogPermission>;
  readonly roles: ReadonlyMap<
    RoleCode,
    { readonly id: string; readonly permissions: ReadonlySet<string> }
  >;
}

/** Estado de acceso de un usuario leído de la base. */
export interface UserAccess {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly status: UserStatus;
  readonly role: RoleCode;
  readonly hasPassword: boolean;
  readonly overrides: OverrideMap;
  readonly effective: ReadonlySet<string>;
  readonly updatedAt: Date;
}

/**
 * Repositorio de consultas de seguridad (no un repositorio genérico): agrupa
 * las lecturas y bloqueos que comparten sesión, colaboradores e invitaciones.
 */
@Injectable()
export class AccessRepository {
  constructor(@Inject(PrismaClient) private readonly prisma: PrismaClient) {}

  async loadCatalog(db: Db = this.prisma): Promise<PermissionCatalog> {
    const [permissions, roles] = await Promise.all([
      db.permission.findMany({ orderBy: { code: 'asc' } }),
      db.role.findMany({
        include: { rolePermissionRoleIdRefs: { include: { permission: true } } },
      }),
    ]);
    return {
      permissions: new Map(permissions.map((p) => [p.code, p])),
      roles: new Map(
        roles.map((role) => [
          role.code,
          {
            id: role.id,
            permissions: new Set(role.rolePermissionRoleIdRefs.map((rp) => rp.permission.code)),
          },
        ]),
      ),
    };
  }

  /** Acceso actual de un usuario (sin bloqueo) o null si no existe. */
  async findAccess(userId: string, db: Db = this.prisma): Promise<UserAccess | null> {
    const user = await db.user.findUnique({
      where: { id: userId },
      include: {
        role: { include: { rolePermissionRoleIdRefs: { include: { permission: true } } } },
        userPermissionOverrideUserIdRefs: { include: { permission: true } },
      },
    });
    if (!user) return null;
    const rolePermissions = new Set(
      user.role.rolePermissionRoleIdRefs.map((rp) => rp.permission.code),
    );
    const overrides = new Map<string, PermissionEffect>(
      user.userPermissionOverrideUserIdRefs.map((o) => [o.permission.code, o.effect]),
    );
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      status: user.status,
      role: user.role.code,
      hasPassword: user.passwordHash !== null && user.passwordHash.length > 0,
      overrides,
      effective: effectivePermissions(rolePermissions, overrides),
      updatedAt: user.updatedAt,
    };
  }

  /**
   * Bloquea filas de usuarios en orden estable (id ascendente) para evitar
   * interbloqueos entre transacciones que tocan al mismo actor y destinatario.
   * Toda modificación de rol, excepciones, estado o tokens de un usuario
   * bloquea antes su fila, por eso basta este bloqueo para serializarlas.
   */
  async lockUsers(tx: Tx, ids: readonly string[]): Promise<void> {
    const unique = [...new Set(ids)].sort();
    if (unique.length === 0) return;
    await tx.$queryRaw`SELECT id FROM users WHERE id IN (${Prisma.join(
      unique.map((id) => Prisma.sql`${id}::uuid`),
    )}) ORDER BY id FOR UPDATE`;
  }

  /**
   * Lleva las excepciones de `before` a `after` tocando solo las filas que
   * cambian: las intactas conservan su assigned_by y assigned_at originales.
   */
  async applyOverrides(
    tx: Tx,
    catalog: PermissionCatalog,
    userId: string,
    before: OverrideMap,
    after: OverrideMap,
    assignedBy: string,
    now: Date,
  ): Promise<void> {
    const stale = [...before.keys()].filter((code) => after.get(code) !== before.get(code));
    if (stale.length > 0) {
      await tx.userPermissionOverride.deleteMany({
        where: {
          userId,
          permissionId: { in: stale.map((code) => catalogPermission(catalog, code).id) },
        },
      });
    }
    const fresh = [...after].filter(([code, effect]) => before.get(code) !== effect);
    if (fresh.length > 0) {
      await tx.userPermissionOverride.createMany({
        data: fresh.map(([code, effect]) => ({
          userId,
          permissionId: catalogPermission(catalog, code).id,
          effect,
          assignedBy,
          assignedAt: now,
        })),
      });
    }
  }

  /** Revoca las sesiones vigentes de un usuario; devuelve cuántas. */
  async revokeSessions(tx: Db, userId: string, now: Date): Promise<number> {
    const { count } = await tx.session.updateMany({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
    });
    return count;
  }

  /** Revoca los tokens abiertos (incluso vencidos) de un usuario. */
  async revokeOpenTokens(
    tx: Db,
    userId: string,
    now: Date,
    kind?: 'INVITATION' | 'RECOVERY',
  ): Promise<number> {
    const { count } = await tx.accessToken.updateMany({
      where: { userId, consumedAt: null, revokedAt: null, ...(kind ? { kind } : {}) },
      data: { revokedAt: now },
    });
    return count;
  }
}

export function catalogPermission(catalog: PermissionCatalog, code: string): CatalogPermission {
  const permission = catalog.permissions.get(code);
  if (!permission) throw new Error(`Permiso fuera del catálogo: ${code}`);
  return permission;
}

export function rolePermissionsOf(catalog: PermissionCatalog, role: RoleCode): ReadonlySet<string> {
  const entry = catalog.roles.get(role);
  if (!entry) throw new Error(`Rol fuera del catálogo: ${role}`);
  return entry.permissions;
}
