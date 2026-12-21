import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { NormalizedEmail } from '../../common/http/validators.js';

const ASSIGNABLE_ROLES = ['ADMIN', 'EDITOR'] as const;
const EFFECTS = ['ALLOW', 'DENY'] as const;

/** Override (OpenAPI v0.3). El código se contrasta con el catálogo persistido. */
export class OverrideDto {
  @IsString()
  @Matches(/^[a-z]+\.[a-z]+$/, { message: 'Permiso desconocido.' })
  @MaxLength(120)
  permission!: string;

  @IsIn(EFFECTS)
  effect!: 'ALLOW' | 'DENY';
}

class DisplayName {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(/\S/, { message: 'No puede estar vacío.' })
  displayName!: string;
}

/** InviteInput (OpenAPI v0.3). */
export class InviteDto extends DisplayName {
  @NormalizedEmail()
  email!: string;

  @IsIn(ASSIGNABLE_ROLES)
  role!: 'ADMIN' | 'EDITOR';

  @IsArray()
  @ArrayMaxSize(28)
  @ValidateNested({ each: true })
  @Type(() => OverrideDto)
  overrides!: OverrideDto[];
}

/** AccessInput (OpenAPI v0.3): reemplazo completo de rol y excepciones. */
export class AccessDto {
  @IsIn(ASSIGNABLE_ROLES)
  role!: 'ADMIN' | 'EDITOR';

  @IsArray()
  @ArrayMaxSize(28)
  @ValidateNested({ each: true })
  @Type(() => OverrideDto)
  overrides!: OverrideDto[];
}

/** UserPatch (OpenAPI v0.3). */
export class UserPatchDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(/\S/, { message: 'No puede estar vacío.' })
  displayName?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'DISABLED'])
  status?: 'ACTIVE' | 'DISABLED';
}

/** Parámetros page/pageSize (DOC-15 §2). */
export class PageQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}

export interface UserSummary {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
  readonly role: 'OWNER' | 'ADMIN' | 'EDITOR';
  readonly status: 'INVITED' | 'ACTIVE' | 'DISABLED';
  readonly updatedAt: string;
}

export interface UserDetail {
  readonly user: UserSummary;
  readonly overrides: readonly { permission: string; effect: 'ALLOW' | 'DENY' }[];
  readonly effectivePermissions: readonly string[];
}

export interface PageInfo {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}
