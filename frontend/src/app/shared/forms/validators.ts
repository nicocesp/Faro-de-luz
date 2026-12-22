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

/** La confirmación ya se tocó y está vacía o no coincide (validador `matchingPasswords`). */
export function confirmationInvalid(form: AbstractControl): boolean {
  const confirmation = form.get('confirmation');
  return !!confirmation?.touched && (form.hasError('mismatch') || !confirmation.value);
}
