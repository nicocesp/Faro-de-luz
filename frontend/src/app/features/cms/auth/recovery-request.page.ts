import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { apiErrorMessage } from '../../../core/api/api-error-message';
import { EMAIL_VALIDATORS } from '../../../shared/forms/validators';

/**
 * Solicitud de recuperación (POST /auth/recovery). La API responde 202 exista o
 * no la cuenta; la pantalla muestra siempre el mismo mensaje.
 */
@Component({
  selector: 'app-recovery-request-page',
  imports: [ReactiveFormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Recuperar acceso</h1>
    @if (sent()) {
      <p role="status">
        Si el correo corresponde a una cuenta activa, enviamos un enlace para crear una contraseña
        nueva. El enlace vence en 30 minutos.
      </p>
    } @else {
      <p>
        Escribe el correo de tu cuenta y te enviaremos un enlace para crear una contraseña nueva.
      </p>
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
        <div class="field">
          <label for="email">Correo electrónico</label>
          <input
            id="email"
            type="email"
            formControlName="email"
            autocomplete="email"
            required
            [attr.aria-invalid]="invalid()"
            [attr.aria-describedby]="invalid() ? 'email-error' : null"
          />
          @if (invalid()) {
            <p id="email-error" class="field-error">Escribe un correo electrónico válido.</p>
          }
        </div>
        @if (error()) {
          <p class="form-error" role="alert">{{ error() }}</p>
        }
        <button type="submit" [disabled]="busy()">Enviar enlace</button>
      </form>
    }
    <p><a routerLink="/cms/ingresar">Volver a iniciar sesión</a></p>
  `,
})
export class RecoveryRequestPage {
  private readonly auth = inject(AuthService);
  protected readonly busy = signal(false);
  protected readonly sent = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({
    email: ['', EMAIL_VALIDATORS],
  });

  protected invalid(): boolean {
    return this.form.controls.email.invalid && this.form.controls.email.touched;
  }

  protected async submit(): Promise<void> {
    this.form.markAllAsTouched();
    if (this.form.invalid || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.auth.requestRecovery(this.form.getRawValue().email);
      this.sent.set(true);
    } catch (error) {
      this.error.set(apiErrorMessage(error, 'No se pudo enviar la solicitud. Inténtalo de nuevo.'));
    } finally {
      this.busy.set(false);
    }
  }
}
