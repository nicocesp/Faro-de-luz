import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentAuth, RequirePermissions } from '../authorization/auth.decorators.js';
import type { AuthContext } from '../authorization/auth-context.js';
import { USERS_MANAGE } from '../authorization/access-policy.js';
import { InvitationService } from './invitation.service.js';
import { UserAccessService } from './user-access.service.js';
import { AccessDto, InviteDto, PageQueryDto, UserPatchDto } from './users.dto.js';
import { UsersQueryService } from './users-query.service.js';

const userId = new ParseUUIDPipe();

/**
 * Colaboradores (OpenAPI v0.3, tag Colaboradores). El guard exige users.manage;
 * las reglas de alcance se revalidan en los servicios dentro de la transacción.
 */
@Controller('cms')
@RequirePermissions(USERS_MANAGE)
export class UsersController {
  constructor(
    private readonly query: UsersQueryService,
    private readonly invitations: InvitationService,
    private readonly accessChanges: UserAccessService,
  ) {}

  @Get('users')
  list(@Query() page: PageQueryDto) {
    return this.query.list(page.page, page.pageSize);
  }

  @Get('permissions')
  catalog() {
    return this.query.catalog();
  }

  @Post('users/invitations')
  @HttpCode(201)
  invite(@CurrentAuth() auth: AuthContext, @Body() body: InviteDto) {
    return this.invitations.invite(auth, body);
  }

  @Get('users/:userId')
  get(@CurrentAuth() auth: AuthContext, @Param('userId', userId) id: string) {
    return this.query.get(auth, id);
  }

  @Patch('users/:userId')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', userId) id: string,
    @Body() body: UserPatchDto,
  ) {
    return this.accessChanges.update(auth, id, body);
  }

  @Put('users/:userId/access')
  replaceAccess(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', userId) id: string,
    @Body() body: AccessDto,
  ) {
    return this.accessChanges.replaceAccess(auth, id, body);
  }

  @Post('users/:userId/invitations')
  @HttpCode(202)
  async resend(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', userId) id: string,
  ): Promise<void> {
    await this.invitations.resend(auth, id);
  }
}
