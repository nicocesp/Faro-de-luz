import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { safeReturnUrl } from '../../../core/auth/auth.guards';
import { AuthService } from '../../../core/auth/auth.service';
import { apiErrorMessage } from '../../../core/api/api-error-message';
import { EMAIL_VALIDATORS, LOGIN_PASSWORD, passwordLength } from '../../../shared/forms/validators';

/** Ingreso al CMS (POST /auth/login). Sin registro público: las cuentas llegan por invitación. */
@Component({
  selector: 'app-login-page',
  imports: [ReactiveFormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Iniciar sesión</h1>
    @if (notice()) {
      <p role="status">{{ notice() }}</p>
    }
    <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <div class="field">
        <label for="email">Correo electrónico</label>
        <input
          id="email"
          type="email"
          formControlName="email"
          autocomplete="username"
          required
          [attr.aria-invalid]="invalid('email')"
          [attr.aria-describedby]="invalid('email') ? 'email-error' : null"
        />
        @if (invalid('email')) {
          <p id="email-error" class="field-error">Escribe un correo electrónico válido.</p>
        }
      </div>
      <div class="field">
        <label for="password">Contraseña</label>
        <input
          id="password"
          type="password"
          formControlName="password"
          autocomplete="current-password"
          required
          [attr.aria-invalid]="invalid('password')"
          [attr.aria-describedby]="invalid('password') ? 'password-error' : null"
        />
        @if (invalid('password')) {
          <p id="password-error" class="field-error">Escribe tu contraseña.</p>
        }
      </div>
      @if (error()) {
        <p class="form-error" role="alert">{{ error() }}</p>
      }
      <button type="submit" [disabled]="busy()">{{ busy() ? 'Ingresando…' : 'Ingresar' }}</button>
    </form>
    <p><a routerLink="/cms/recuperar">¿Olvidaste tu contraseña?</a></p>
  `,
})
export class LoginPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** Ruta a la que volver tras ingresar (?volver=), solo dentro de /cms. */
  readonly volver = input<string>();
  /** Aviso de la pantalla anterior (?aviso=), p. ej. tras cambiar la contraseña. */
  readonly aviso = input<string>();

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({
    email: ['', EMAIL_VALIDATORS],
    password: ['', [passwordLength(LOGIN_PASSWORD.min, LOGIN_PASSWORD.max)]],
  });

  protected notice(): string | null {
    switch (this.aviso()) {
      case 'contrasena':
        return 'Tu contraseña cambió. Ingresa de nuevo con la contraseña nueva.';
      case 'restablecida':
        return 'Tu contraseña quedó restablecida. Ya puedes ingresar.';
      case 'invitacion':
        return 'Tu cuenta quedó activa. Ya puedes ingresar.';
      case 'salida':
        return 'Cerraste la sesión.';
      default:
        return null;
    }
  }

  protected invalid(name: 'email' | 'password'): boolean {
    const control = this.form.controls[name];
    return control.invalid && control.touched;
  }

  protected async submit(): Promise<void> {
    this.form.markAllAsTouched();
    if (this.form.invalid || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    const { email, password } = this.form.getRawValue();
    try {
      await this.auth.login(email, password);
      await this.router.navigateByUrl(safeReturnUrl(this.volver()));
    } catch (error) {
      this.error.set(apiErrorMessage(error, 'No se pudo iniciar sesión. Inténtalo de nuevo.'));
      this.form.controls.password.reset();
    } finally {
      this.busy.set(false);
    }
  }
}
