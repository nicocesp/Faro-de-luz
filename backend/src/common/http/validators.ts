import { Transform } from 'class-transformer';
import { ValidateBy, type ValidationOptions } from 'class-validator';
import { isValidNormalizedEmail, normalizeEmail } from '../security/email.js';
import { passwordLength } from '../security/password-policy.js';

/** Normaliza (trim + minúsculas) y valida un correo ASCII de hasta 254 caracteres. */
export function NormalizedEmail(options?: ValidationOptions): PropertyDecorator {
  const transform = Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeEmail(value) : value,
  );
  const validate = ValidateBy(
    {
      name: 'isNormalizedEmail',
      validator: {
        validate: (value: unknown) => typeof value === 'string' && isValidNormalizedEmail(value),
        defaultMessage: () => 'Debe ser un correo electrónico válido.',
      },
    },
    options,
  );
  return (target, key) => {
    transform(target, key);
    validate(target, key);
  };
}

/**
 * Contraseña como texto exacto: longitud en caracteres Unicode entre min y max.
 * No recorta ni transforma; el mensaje nunca incluye el valor.
 */
export function PasswordLength(
  min: number,
  max: number,
  options?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: 'passwordLength',
      validator: {
        validate: (value: unknown) => {
          if (typeof value !== 'string') return false;
          const length = passwordLength(value);
          return length >= min && length <= max;
        },
        defaultMessage: () => `Debe tener entre ${String(min)} y ${String(max)} caracteres.`,
      },
    },
    options,
  );
}
