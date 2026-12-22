import { Module } from '@nestjs/common';
import { AttemptLimiter, LIMITER_CLOCK } from './attempt-limiter.js';
import { Argon2PasswordHasher, PasswordHasher } from './password-hasher.js';

/** Primitivas de seguridad compartidas por auth y colaboradores. */
@Module({
  providers: [
    { provide: PasswordHasher, useClass: Argon2PasswordHasher },
    { provide: LIMITER_CLOCK, useValue: () => Date.now() },
    AttemptLimiter,
  ],
  exports: [PasswordHasher, AttemptLimiter],
})
export class SecurityModule {}
