import { HttpException } from '@nestjs/common';

/** Códigos del catálogo de errores de DOC-15 §7 emitidos hasta la Fase 03. */
export const ErrorCode = {
  INVALID_REQUEST: 'INVALID_REQUEST',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  FORBIDDEN: 'FORBIDDEN',
  CSRF_INVALID: 'CSRF_INVALID',
  NOT_FOUND: 'NOT_FOUND',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  PROTECTED_RESOURCE: 'PROTECTED_RESOURCE',
  DUPLICATE_EMAIL: 'DUPLICATE_EMAIL',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  INVALID_TOKEN: 'INVALID_TOKEN',
  RATE_LIMITED: 'RATE_LIMITED',
  EXTERNAL_SERVICE_UNAVAILABLE: 'EXTERNAL_SERVICE_UNAVAILABLE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface FieldError {
  readonly field: string;
  readonly code: string;
  readonly message: string;
}

/** Cuerpo de error del contrato OpenAPI (components.schemas.Error). */
export interface ApiErrorBody {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly requestId: string;
  readonly fieldErrors?: readonly FieldError[];
}

/**
 * Excepción con un código del catálogo. Los módulos de negocio de fases
 * posteriores la usarán para sus códigos (REVISION_CONFLICT, etc.) sin tocar
 * el filtro global.
 */
export class ApiException extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    readonly fieldErrors?: readonly FieldError[],
  ) {
    super(message, status);
  }

  /** Segundos de espera para 429 (cabecera Retry-After); solo en límites propios. */
  get retryAfterSeconds(): number | undefined {
    return undefined;
  }
}
