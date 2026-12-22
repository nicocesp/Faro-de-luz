import { Controller, Get, Inject, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PrismaClient, type Prisma } from '../../../generated/prisma/client.js';
import { RequirePermissions } from '../authorization/auth.decorators.js';

/** RFC 3339 con zona explícita (Z u offset), como exige el contrato. */
const RFC3339_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export class AuditQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
  @IsOptional() @IsISO8601({ strict: true }) @Matches(RFC3339_WITH_ZONE) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) @Matches(RFC3339_WITH_ZONE) to?: string;
  @IsOptional() @IsUUID() actorId?: string;
  @IsOptional() @IsString() @MaxLength(80) targetType?: string;
  @IsOptional() @IsString() @MaxLength(180) targetId?: string;
  @IsOptional() @IsString() @MaxLength(80) action?: string;
}

/**
 * GET /api/v1/cms/audit (listAudit). Solo lectura con audit.read: no existen
 * rutas para editar ni borrar auditoría. Orden occurredAt descendente con id
 * como desempate. `details` ya se guarda como proyección sin secretos.
 */
@Controller('cms/audit')
@RequirePermissions('audit.read')
export class AuditController {
  constructor(@Inject(PrismaClient) private readonly prisma: PrismaClient) {}

  @Get()
  async list(@Query() q: AuditQueryDto) {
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
