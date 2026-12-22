import { Module } from '@nestjs/common';
import { SecurityModule } from '../../common/security/security.module.js';
import { MailModule } from '../../infrastructure/mail/mail.module.js';
import { AccessTokensModule } from '../access-tokens/access-tokens.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthorizationModule } from '../authorization/authorization.module.js';
import { InvitationService } from './invitation.service.js';
import { UserAccessService } from './user-access.service.js';
import { UsersController } from './users.controller.js';
import { UsersQueryService } from './users-query.service.js';

@Module({
  imports: [SecurityModule, AccessTokensModule, AuthorizationModule, AuditModule, MailModule],
  controllers: [UsersController],
  providers: [UsersQueryService, InvitationService, UserAccessService],
  exports: [InvitationService],
})
export class UsersModule {}
