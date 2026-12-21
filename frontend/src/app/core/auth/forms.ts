import { HttpErrorResponse } from '@angular/common/http';
import {
  type AbstractControl,
  type ValidationErrors,
  type ValidatorFn,
  Validators,
} from '@angular/forms';

/** Política de DOC-15/F3-02: nueva contraseña 12–128 caracteres; al ingresar, 1–128. */
export const NEW_PASSWORD = { min: 12, max: 128 } as const;
export const LOGIN_PASSWORD = { min: 1, max: 128 } as const;

/** Correo obligatorio, con formato válido y dentro del máximo del contrato (254). */
export const EMAIL_VALIDATORS: ValidatorFn[] = [
  (control) => Validators.required(control),
  (control) => Validators.email(control),
  Validators.maxLength(254),
];

/** Cuenta caracteres (puntos de código), igual que el backend; no recorta ni transforma. */
export function characterCount(value: string): number {
  return value.match(/./gsu)?.length ?? 0;
}

export function passwordLength(min: number, max: number): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const value = typeof control.value === 'string' ? control.value : '';
    const length = characterCount(value);
    return length < min || length > max ? { passwordLength: { min, max, length } } : null;
  };
}

/** Validador de grupo: `confirmation` debe coincidir exactamente con `password`. */
export function matchingPasswords(password: string, confirmation: string): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null => {
    const first = group.get(password)?.value as unknown;
    const second = group.get(confirmation)?.value as unknown;
    return second && first !== second ? { mismatch: true } : null;
  };
}

/**
 * Mensaje para el usuario a partir de un error de la API. La API ya responde en
 * español y sin detalles sensibles; aquí solo se cubren conexión y límites.
 */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof HttpErrorResponse)) return fallback;
  if (error.status === 0) return 'No se pudo conectar con el servidor. Inténtalo de nuevo.';
  if (error.status === 429) {
    const seconds = Number(error.headers.get('Retry-After'));
    const minutes = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds / 60) : 15;
    return `Demasiados intentos. Espera ${String(minutes)} ${minutes === 1 ? 'minuto' : 'minutos'} e inténtalo de nuevo.`;
  }
  const body = error.error as { message?: unknown } | null;
  if (error.status >= 400 && error.status < 500 && typeof body?.message === 'string') {
    return body.message;
  }
  return fallback;
}
