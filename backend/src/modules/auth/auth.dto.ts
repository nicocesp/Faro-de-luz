import { IsString, MaxLength, MinLength } from 'class-validator';
import { NormalizedEmail, PasswordLength } from '../../common/http/validators.js';
import { PASSWORD_LIMITS } from '../../common/security/password-policy.js';

/** LoginInput (OpenAPI v0.3). */
export class LoginDto {
  @NormalizedEmail()
  email!: string;

  @IsString()
  @PasswordLength(PASSWORD_LIMITS.loginMin, PASSWORD_LIMITS.max)
  password!: string;
}

/** EmailInput (OpenAPI v0.3). */
export class EmailDto {
  @NormalizedEmail()
  email!: string;
}

/** TokenPasswordInput (OpenAPI v0.3): aceptar invitación y completar recuperación. */
export class TokenPasswordDto {
  @IsString()
  @MinLength(32)
  @MaxLength(256)
  token!: string;

  @IsString()
  @PasswordLength(PASSWORD_LIMITS.newMin, PASSWORD_LIMITS.max)
  password!: string;
}

/** ChangePasswordInput (OpenAPI v0.3). */
export class ChangePasswordDto {
  @IsString()
  @PasswordLength(PASSWORD_LIMITS.loginMin, PASSWORD_LIMITS.max)
  currentPassword!: string;

  @IsString()
  @PasswordLength(PASSWORD_LIMITS.newMin, PASSWORD_LIMITS.max)
  newPassword!: string;
}

/** Me (OpenAPI v0.3). */
export interface MeResponse {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: 'OWNER' | 'ADMIN' | 'EDITOR';
  readonly permissions: readonly string[];
  readonly expiresAt: string;
}
