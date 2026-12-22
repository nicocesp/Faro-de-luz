import { Module } from '@nestjs/common';
import { SecurityModule } from '../../common/security/security.module.js';
import { MailModule } from '../../infrastructure/mail/mail.module.js';
import { AccessTokensModule } from '../access-tokens/access-tokens.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthorizationModule } from '../authorization/authorization.module.js';
import { AuthController } from './auth.controller.js';
import { CsrfService } from './csrf.service.js';
import { InvitationAcceptanceService } from './invitation-acceptance.service.js';
import { LoginService } from './login.service.js';
import { PasswordService } from './password.service.js';
import { RecoveryService } from './recovery.service.js';
import { SessionService } from './session.service.js';

/** Autenticación: login, sesión, CSRF, recuperación, invitación y contraseña. */
@Module({
  imports: [SecurityModule, AccessTokensModule, AuthorizationModule, AuditModule, MailModule],
  controllers: [AuthController],
  providers: [
    SessionService,
    CsrfService,
    LoginService,
    PasswordService,
    RecoveryService,
    InvitationAcceptanceService,
  ],
  exports: [SessionService, CsrfService],
})
export class AuthModule {}
