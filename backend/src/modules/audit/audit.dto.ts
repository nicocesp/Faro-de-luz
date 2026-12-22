import { Type } from 'class-transformer';
import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** RFC 3339 con zona explícita (Z u offset), como exige el contrato. */
const RFC3339_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export class AuditQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
  @IsOptional() @IsISO8601({ strict: true }) @Matches(RFC3339_WITH_ZONE) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) @Matches(RFC3339_WITH_ZONE) to?: string;
  @IsOptional() @IsUUID() actorId?: string;
  @IsOptional() @IsString() @MaxLength(80) targetType?: string;
  @IsOptional() @IsString() @MaxLength(180) targetId?: string;
  @IsOptional() @IsString() @MaxLength(80) action?: string;
}
