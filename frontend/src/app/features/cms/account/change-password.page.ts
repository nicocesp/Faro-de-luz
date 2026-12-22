import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import {
  apiErrorMessage,
  LOGIN_PASSWORD,
  matchingPasswords,
  NEW_PASSWORD,
  passwordLength,
} from '../../../shared/forms/validators';

/** Cambio de contraseña (POST /auth/password). La API cierra todas las sesiones de la cuenta. */
@Component({
  selector: 'app-change-password-page',
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Cambiar contraseña</h1>
    <p>Al cambiarla se cerrarán todas tus sesiones, también esta.</p>
    <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <div class="field">
        <label for="current">Contraseña actual</label>
        <input
          id="current"
          type="password"
          formControlName="currentPassword"
          autocomplete="current-password"
          required
          [attr.aria-invalid]="invalid('currentPassword')"
          [attr.aria-describedby]="invalid('currentPassword') ? 'current-error' : null"
        />
        @if (invalid('currentPassword')) {
          <p id="current-error" class="field-error">Escribe tu contraseña actual.</p>
        }
      </div>
      <div class="field">
        <label for="new">Contraseña nueva</label>
        <input
          id="new"
          type="password"
          formControlName="newPassword"
          autocomplete="new-password"
          required
          aria-describedby="new-hint"
          [attr.aria-invalid]="invalid('newPassword')"
        />
        <p id="new-hint" class="field-hint" [class.field-error]="invalid('newPassword')">
          Entre {{ policy.min }} y {{ policy.max }} caracteres.
        </p>
      </div>
      <div class="field">
        <label for="confirmation">Confirmar contraseña nueva</label>
        <input
          id="confirmation"
          type="password"
          formControlName="confirmation"
          autocomplete="new-password"
          required
          [attr.aria-invalid]="mismatch()"
          [attr.aria-describedby]="mismatch() ? 'confirmation-error' : null"
        />
        @if (mismatch()) {
          <p id="confirmation-error" class="field-error">Las contraseñas no coinciden.</p>
        }
      </div>
      @if (error()) {
        <p class="form-error" role="alert">{{ error() }}</p>
      }
      <button type="submit" [disabled]="busy()">Cambiar contraseña</button>
    </form>
  `,
})
export class ChangePasswordPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly policy = NEW_PASSWORD;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group(
    {
      currentPassword: ['', [passwordLength(LOGIN_PASSWORD.min, LOGIN_PASSWORD.max)]],
      newPassword: ['', [passwordLength(NEW_PASSWORD.min, NEW_PASSWORD.max)]],
      confirmation: [''],
    },
    { validators: [matchingPasswords('newPassword', 'confirmation')] },
  );

  protected invalid(name: 'currentPassword' | 'newPassword'): boolean {
    const control = this.form.controls[name];
    return control.invalid && control.touched;
  }

  protected mismatch(): boolean {
    const confirmation = this.form.controls.confirmation;
    return confirmation.touched && (this.form.hasError('mismatch') || !confirmation.value);
  }

  protected async submit(): Promise<void> {
    this.form.markAllAsTouched();
    if (this.form.invalid || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    const { currentPassword, newPassword } = this.form.getRawValue();
    try {
      await this.auth.changePassword(currentPassword, newPassword);
      this.form.reset();
      await this.router.navigate(['/cms/ingresar'], { queryParams: { aviso: 'contrasena' } });
    } catch (error) {
      this.error.set(
        apiErrorMessage(error, 'No se pudo cambiar la contraseña. Inténtalo de nuevo.'),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
