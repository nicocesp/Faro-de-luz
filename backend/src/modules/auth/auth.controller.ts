import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AttemptLimiter } from '../../common/security/attempt-limiter.js';
import { sortedPermissions } from '../authorization/effective-permissions.js';
import { AccessRepository } from '../authorization/access-repository.js';
import { InvitationService } from '../users/invitation.service.js';
import type { AuthContext } from '../authorization/auth-context.js';
import { CurrentAuth, Public } from '../authorization/auth.decorators.js';
import {
  ChangePasswordDto,
  EmailDto,
  LoginDto,
  type MeResponse,
  TokenPasswordDto,
} from './auth.dto.js';
import { CsrfService } from './csrf.service.js';
import { LoginService } from './login.service.js';
import { PasswordService } from './password.service.js';
import { RecoveryService } from './recovery.service.js';
import { clearedSessionCookie, sessionCookie } from './session-cookie.js';
import { SessionService } from './session.service.js';

function toMe(auth: Omit<AuthContext, 'sessionId'>): MeResponse {
  return {
    id: auth.userId,
    email: auth.email,
    displayName: auth.displayName,
    role: auth.role,
    permissions: sortedPermissions(auth.permissions),
    expiresAt: auth.expiresAt.toISOString(),
  };
}

/**
 * Operaciones /auth del contrato (8). Los controladores solo traducen HTTP:
 * las reglas viven en los servicios. Las respuestas llevan Cache-Control:
 * no-store (hook global) y el secreto de sesión solo viaja en la cookie.
 */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly login: LoginService,
    private readonly sessions: SessionService,
    private readonly csrf: CsrfService,
    private readonly passwords: PasswordService,
    private readonly recovery: RecoveryService,
    private readonly invitations: InvitationService,
    private readonly limiter: AttemptLimiter,
    private readonly access: AccessRepository,
  ) {}

  @Post('login')
  @Public()
  @HttpCode(200)
  async signIn(
    @Body() body: LoginDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<MeResponse> {
    const session = await this.login.login(body.email, body.password, request.ip);
    const user = await this.access.findAccess(session.userId);
    if (!user) throw new Error('Usuario de la sesión no encontrado');
    void reply.header('set-cookie', sessionCookie(session.token));
    return toMe({
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      permissions: user.effective,
      expiresAt: session.expiresAt,
    });
  }

  @Get('me')
  me(@CurrentAuth() auth: AuthContext): MeResponse {
    return toMe(auth);
  }

  @Get('csrf')
  csrfToken(@CurrentAuth() auth: AuthContext): { csrfToken: string } {
    return { csrfToken: this.csrf.tokenFor(auth.sessionId) };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @CurrentAuth() auth: AuthContext,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.sessions.end(auth, new Date());
    void reply.header('set-cookie', clearedSessionCookie());
  }

  @Post('recovery')
  @Public()
  @HttpCode(202)
  requestRecovery(@Body() body: EmailDto, @Req() request: FastifyRequest): void {
    this.recovery.request(body.email, request.ip);
  }

  @Post('recovery/complete')
  @Public()
  @HttpCode(204)
  async completeRecovery(
    @Body() body: TokenPasswordDto,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.recovery.complete(body.token, body.password, request.ip);
  }

  @Post('invitations/accept')
  @Public()
  @HttpCode(204)
  async acceptInvitation(
    @Body() body: TokenPasswordDto,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    this.limiter.consume([`token:ip:${request.ip}`]);
    await this.invitations.accept(body.token, body.password);
  }

  @Post('password')
  @HttpCode(204)
  async changePassword(
    @CurrentAuth() auth: AuthContext,
    @Body() body: ChangePasswordDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.passwords.change(auth, body.currentPassword, body.newPassword, request.ip);
    void reply.header('set-cookie', clearedSessionCookie());
  }
}
