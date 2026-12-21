import { readdirSync } from 'node:fs';
import { Prisma, type PrismaClient } from '../../../generated/prisma/client.js';
import type { Tx } from '../../infrastructure/persistence/db.js';
import { AuditAction, type AuditLog } from '../audit/audit-log.js';

/** Catálogo aprobado (seed v0.4 del paquete físico v0.3). */
export const EXPECTED_CATALOG = { roles: 3, permissions: 27, grants: 45 } as const;

/** Identidades institucionales iniciales (DOC-15 §5, adenda v0.3; sin página contact). */
export const INSTITUTIONAL_IDENTITIES = [
  { kind: 'PROFILE', routeKey: 'profile' },
  { kind: 'THEME', routeKey: 'theme' },
  { kind: 'PAGE', routeKey: 'home' },
  { kind: 'PAGE', routeKey: 'church' },
  { kind: 'PAGE', routeKey: 'new' },
] as const;

export class OwnerAlreadyExistsError extends Error {
  constructor() {
    super('Ya existe una cuenta propietaria. El alta inicial solo puede hacerse una vez.');
    this.name = 'OwnerAlreadyExistsError';
  }
}

export class BootstrapPreconditionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BootstrapPreconditionError';
  }
}

export interface OwnerBootstrapInput {
  readonly email: string;
  readonly displayName: string;
  /** Hash Argon2id ya calculado: la contraseña en claro no llega a este servicio. */
  readonly passwordHash: string;
}

export interface OwnerBootstrapResult {
  readonly ownerId: string;
  readonly contentIds: readonly string[];
}

/** Nombres de las migraciones del repositorio (prisma/migrations/<nombre>/). */
export function localMigrationNames(migrationsDir: string): string[] {
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/**
 * Alta única del propietario inicial (F3-03, cierra R05). Todo ocurre en una
 * transacción que primero bloquea la fila estable del rol OWNER (SELECT … FOR
 * UPDATE): dos ejecuciones simultáneas quedan serializadas y la segunda, al
 * obtener el bloqueo, ya ve el OWNER confirmado y se rechaza. Un count seguido
 * de un insert sin ese bloqueo no bastaría. Cualquier fallo revierte el
 * usuario, las identidades, los borradores y la auditoría.
 *
 * Es la única ruta que crea un OWNER: invitaciones y cambios de acceso rechazan
 * ese rol en AccessPolicy y en sus DTO (solo ADMIN/EDITOR).
 */
export class OwnerBootstrapService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditLog,
    private readonly migrationNames: readonly string[],
  ) {}

  async run(input: OwnerBootstrapInput, now = new Date()): Promise<OwnerBootstrapResult> {
    return this.prisma.$transaction(async (tx) => {
      const ownerRole = await this.lockOwnerRole(tx);
      await this.assertMigrated(tx);
      await this.assertCatalog(tx);

      if ((await tx.user.count({ where: { roleId: ownerRole } })) > 0)
        throw new OwnerAlreadyExistsError();
      const existing = await tx.contentItem.count({
        where: { kind: { in: ['PROFILE', 'THEME', 'PAGE'] } },
      });
      if (existing > 0) {
        throw new BootstrapPreconditionError(
          'Ya existen identidades institucionales sin propietario: la base no está en estado inicial.',
        );
      }
      if (await tx.user.findUnique({ where: { email: input.email }, select: { id: true } })) {
        throw new BootstrapPreconditionError('Ya existe una cuenta con ese correo.');
      }

      const owner = await tx.user.create({
        data: {
          email: input.email,
          displayName: input.displayName,
          passwordHash: input.passwordHash,
          status: 'ACTIVE',
          roleId: ownerRole,
          createdAt: now,
          updatedAt: now,
        },
        select: { id: true },
      });

      const contentIds: string[] = [];
      for (const identity of INSTITUTIONAL_IDENTITIES) {
        contentIds.push(await this.createDraftIdentity(tx, identity, owner.id, now));
      }

      await this.audit.record(tx, {
        actorId: null,
        action: AuditAction.OWNER_BOOTSTRAP,
        targetType: 'user',
        targetId: owner.id,
        details: { identities: INSTITUTIONAL_IDENTITIES.map((i) => `${i.kind}:${i.routeKey}`) },
        occurredAt: now,
      });
      return { ownerId: owner.id, contentIds };
    });
  }

  private async lockOwnerRole(tx: Tx): Promise<string> {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM roles WHERE code = 'OWNER' FOR UPDATE`;
    const id = rows[0]?.id;
    if (!id)
      throw new BootstrapPreconditionError('Falta el seed institucional: no existe el rol OWNER.');
    return id;
  }

  private async assertMigrated(tx: Tx): Promise<void> {
    const applied = await tx.$queryRaw<{ migration_name: string }[]>(
      Prisma.sql`SELECT migration_name FROM _prisma_migrations
                 WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
    );
    const done = new Set(applied.map((row) => row.migration_name));
    const pending = this.migrationNames.filter((name) => !done.has(name));
    if (this.migrationNames.length === 0 || pending.length > 0) {
      throw new BootstrapPreconditionError(
        `Hay migraciones sin aplicar (${pending.join(', ') || 'ninguna encontrada'}). Ejecuta npm run db:migrate.`,
      );
    }
  }

  private async assertCatalog(tx: Tx): Promise<void> {
    const [roles, permissions, grants] = await Promise.all([
      tx.role.count(),
      tx.permission.count(),
      tx.rolePermission.count(),
    ]);
    if (
      roles !== EXPECTED_CATALOG.roles ||
      permissions !== EXPECTED_CATALOG.permissions ||
      grants !== EXPECTED_CATALOG.grants
    ) {
      throw new BootstrapPreconditionError(
        `El catálogo no coincide con el seed v0.4 (roles ${String(roles)}/3, permisos ${String(permissions)}/27, asignaciones ${String(grants)}/45). Ejecuta npm run db:seed.`,
      );
    }
  }

  /** Identidad + borrador DRAFT rev 1 + extensión 1:1 vacía (sin inventar contenido). */
  private async createDraftIdentity(
    tx: Tx,
    identity: (typeof INSTITUTIONAL_IDENTITIES)[number],
    ownerId: string,
    now: Date,
  ): Promise<string> {
    const item = await tx.contentItem.create({
      data: { kind: identity.kind, routeKey: identity.routeKey, createdAt: now },
      select: { id: true },
    });
    const edition = await tx.contentEdition.create({
      data: {
        contentId: item.id,
        stage: 'DRAFT',
        revision: 1,
        reviewState: 'NOT_REQUESTED',
        createdBy: ownerId,
        updatedBy: ownerId,
        createdAt: now,
        updatedAt: now,
      },
      select: { id: true },
    });
    const editionId = edition.id;
    if (identity.kind === 'PROFILE') await tx.churchProfileEdition.create({ data: { editionId } });
    else if (identity.kind === 'THEME') await tx.themeEdition.create({ data: { editionId } });
    else await tx.pageEdition.create({ data: { editionId } });
    return item.id;
  }
}
