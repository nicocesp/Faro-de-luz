import { Module } from '@nestjs/common';
import { AccessTokenService } from '../../modules/access-tokens/access-token.service.js';
import { AttemptLimiter, LIMITER_CLOCK } from './attempt-limiter.js';
import { Argon2PasswordHasher, PasswordHasher } from './password-hasher.js';

/** Primitivas de seguridad compartidas por auth y colaboradores. */
@Module({
  providers: [
    { provide: PasswordHasher, useClass: Argon2PasswordHasher },
    { provide: LIMITER_CLOCK, useValue: () => Date.now() },
    AttemptLimiter,
    AccessTokenService,
  ],
  exports: [PasswordHasher, AttemptLimiter, AccessTokenService],
})
export class SecurityModule {}
