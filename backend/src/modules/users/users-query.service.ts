import { Inject, Injectable } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma/client.js';
import { forbidden } from '../authorization/access-policy.js';
import { AccessRepository } from '../authorization/access-repository.js';
import type { AuthContext } from '../authorization/auth-context.js';
import { notFound } from './invitation.service.js';
import { toDetail, toSummary } from './user-view.js';
import type { PageInfo, UserDetail, UserSummary } from './users.dto.js';

/** Consultas de colaboradores y del catálogo de roles/permisos. */
@Injectable()
export class UsersQueryService {
  constructor(
    @Inject(PrismaClient) private readonly prisma: PrismaClient,
    private readonly access: AccessRepository,
  ) {}

  /**
   * OWNER ve a todos. Un ADMIN ve las cuentas EDITOR que administra y, como
   * referencia no editable, las demás (mismos campos mínimos del resumen).
   */
  async list(
    page: number,
    pageSize: number,
  ): Promise<{ items: UserSummary[]; pagination: PageInfo }> {
    const [total, users] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.findMany({
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          displayName: true,
          email: true,
          status: true,
          updatedAt: true,
          role: { select: { code: true } },
        },
      }),
    ]);
    return {
      items: users.map((u) => toSummary({ ...u, role: u.role.code })),
      pagination: { page, pageSize, total },
    };
  }

  /** Detalle con excepciones: OWNER cualquiera; los demás solo EDITOR. */
  async get(auth: AuthContext, userId: string): Promise<UserDetail> {
    const target = await this.access.findAccess(userId);
    if (!target) throw notFound();
    if (auth.role !== 'OWNER' && target.role !== 'EDITOR') {
      throw forbidden('Solo puedes consultar cuentas con rol Editor.');
    }
    return toDetail(target);
  }

  async catalog(): Promise<{
    roles: { role: 'OWNER' | 'ADMIN' | 'EDITOR'; permissions: string[] }[];
    permissions: { code: string; description: string; delegable: boolean }[];
  }> {
    const catalog = await this.access.loadCatalog();
    const order = ['OWNER', 'ADMIN', 'EDITOR'] as const;
    return {
      roles: order
        .filter((role) => catalog.roles.has(role))
        .map((role) => ({
          role,
          permissions: [...(catalog.roles.get(role)?.permissions ?? [])].sort(),
        })),
      permissions: [...catalog.permissions.values()].map((p) => ({
        code: p.code,
        description: p.description,
        delegable: p.delegable,
      })),
    };
  }
}
