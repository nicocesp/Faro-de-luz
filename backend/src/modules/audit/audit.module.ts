import { Module } from '@nestjs/common';
import { AuditQueryService } from './audit-query.service.js';
import { AuditController } from './audit.controller.js';
import { AuditLog } from './audit-log.js';

@Module({
  controllers: [AuditController],
  providers: [AuditLog, AuditQueryService],
  exports: [AuditLog],
})
export class AuditModule {}
