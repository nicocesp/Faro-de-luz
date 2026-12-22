import { Inject, Injectable } from '@nestjs/common';
import { PrismaClient, type Prisma } from '../../../generated/prisma/client.js';
import type { AuditQueryDto } from './audit.dto.js';

/** Lectura paginada de la auditoría: occurredAt descendente, id como desempate. */
@Injectable()
export class AuditQueryService {
  constructor(@Inject(PrismaClient) private readonly prisma: PrismaClient) {}

  async list(q: AuditQueryDto) {
    const where: Prisma.AuditLogWhereInput = {
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.targetType ? { targetType: q.targetType } : {}),
      ...(q.targetId ? { targetId: q.targetId } : {}),
      ...(q.action ? { action: q.action } : {}),
      ...(q.from || q.to
        ? {
            occurredAt: {
              ...(q.from ? { gte: new Date(q.from) } : {}),
              ...(q.to ? { lte: new Date(q.to) } : {}),
            },
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        actorId: row.actorId,
        origin: row.origin,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        occurredAt: row.occurredAt.toISOString(),
        details: (row.details ?? null) as Record<string, unknown> | null,
      })),
      pagination: { page: q.page, pageSize: q.pageSize, total },
    };
  }
}
