import { Controller, Get, Query } from '@nestjs/common';
import { RequirePermissions } from '../authorization/auth.decorators.js';
import { AuditQueryService } from './audit-query.service.js';
import { AuditQueryDto } from './audit.dto.js';

/**
 * GET /api/v1/cms/audit (listAudit). Solo lectura con audit.read: no existen
 * rutas para editar ni borrar auditoría. `details` ya se guarda como
 * proyección sin secretos.
 */
@Controller('cms/audit')
@RequirePermissions('audit.read')
export class AuditController {
  constructor(private readonly query: AuditQueryService) {}

  @Get()
  list(@Query() q: AuditQueryDto) {
    return this.query.list(q);
  }
}
