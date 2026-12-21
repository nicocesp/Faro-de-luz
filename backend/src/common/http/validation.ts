import { ValidationPipe, type ValidationError } from '@nestjs/common';
import { ApiException, ErrorCode, type FieldError } from '../errors/api-error.js';

function toUpperSnake(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
}

/** Aplana los errores de class-validator (incluidos los anidados) a fieldErrors. */
export function toFieldErrors(errors: readonly ValidationError[], parent = ''): FieldError[] {
  return errors.flatMap((error) => {
    const field = parent ? `${parent}.${error.property}` : error.property;
    const own = Object.entries(error.constraints ?? {}).map(([constraint, message]) => ({
      field,
      code: toUpperSnake(constraint),
      message,
    }));
    return [...own, ...toFieldErrors(error.children ?? [], field)];
  });
}

/**
 * ValidationPipe global según DOC-15 §2: lista blanca, rechazo de propiedades
 * desconocidas y errores con el formato del contrato (400 INVALID_REQUEST).
 */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    stopAtFirstError: false,
    exceptionFactory: (errors) =>
      new ApiException(
        400,
        ErrorCode.INVALID_REQUEST,
        'La solicitud contiene datos no válidos.',
        toFieldErrors(errors),
      ),
  });
}
