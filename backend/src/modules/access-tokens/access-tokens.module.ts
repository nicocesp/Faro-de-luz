import { Module } from '@nestjs/common';
import { AccessTokenService } from './access-token.service.js';

/** Enlaces de un solo uso (invitación y recuperación) sobre `access_tokens`. */
@Module({ providers: [AccessTokenService], exports: [AccessTokenService] })
export class AccessTokensModule {}
