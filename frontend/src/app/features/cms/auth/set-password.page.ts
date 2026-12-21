import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import {
  apiErrorMessage,
  matchingPasswords,
  NEW_PASSWORD,
  passwordLength,
} from '../../../core/auth/forms';
import { takeFragmentToken } from '../../../core/auth/fragment-token';

export type SetPasswordMode = 'recovery' | 'invitation';

const TEXT = {
  recovery: {
    title: 'Crear una contraseña nueva',
    intro: 'Escribe la contraseña nueva para tu cuenta.',
    missing: 'El enlace no es válido o está incompleto. Solicita uno nuevo.',
    retry: '/cms/recuperar',
    retryLabel: 'Solicitar otro enlace',
    done: 'restablecida',
  },
  invitation: {
    title: 'Aceptar invitación',
    intro: 'Crea la contraseña con la que vas a ingresar al CMS.',
    missing: 'El enlace de invitación no es válido o está incompleto. Pide una invitación nueva.',
    retry: '/cms/ingresar',
    retryLabel: 'Ir a iniciar sesión',
    done: 'invitacion',
  },
} as const;

/**
 * Pantalla común para POST /auth/recovery/complete y POST /auth/invitations/accept.
 * El token llega en el fragmento del enlace y se quita de la URL al cargar.
 */
@Component({
  selector: 'app-set-password-page',
  imports: [ReactiveFormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>{{ text().title }}</h1>
    @if (!token) {
      <p role="alert">{{ text().missing }}</p>
      <p>
        <a [routerLink]="text().retry">{{ text().retryLabel }}</a>
      </p>
    } @else {
      <p>{{ text().intro }}</p>
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
        <div class="field">
          <label for="password">Contraseña nueva</label>
          <input
            id="password"
            type="password"
            formControlName="password"
            autocomplete="new-password"
            required
            aria-describedby="password-hint"
            [attr.aria-invalid]="invalidPassword()"
          />
          <p id="password-hint" class="field-hint" [class.field-error]="invalidPassword()">
            Entre {{ policy.min }} y {{ policy.max }} caracteres. Puedes usar una frase larga.
          </p>
        </div>
        <div class="field">
          <label for="confirmation">Confirmar contraseña</label>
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
        <button type="submit" [disabled]="busy()">Guardar contraseña</button>
      </form>
    }
  `,
})
export class SetPasswordPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** Viene de `data` en la definición de la ruta. */
  readonly mode = input.required<SetPasswordMode>();
  protected readonly text = () => TEXT[this.mode()];
  protected readonly policy = NEW_PASSWORD;
  protected readonly token = takeFragmentToken();

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group(
    {
      password: ['', [passwordLength(NEW_PASSWORD.min, NEW_PASSWORD.max)]],
      confirmation: [''],
    },
    { validators: [matchingPasswords('password', 'confirmation')] },
  );

  protected invalidPassword(): boolean {
    const control = this.form.controls.password;
    return control.invalid && control.touched;
  }

  protected mismatch(): boolean {
    const confirmation = this.form.controls.confirmation;
    return confirmation.touched && (this.form.hasError('mismatch') || !confirmation.value);
  }

  protected async submit(): Promise<void> {
    this.form.markAllAsTouched();
    if (!this.token || this.form.invalid || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    const { password } = this.form.getRawValue();
    try {
      if (this.mode() === 'recovery') await this.auth.completeRecovery(this.token, password);
      else await this.auth.acceptInvitation(this.token, password);
      this.form.reset();
      await this.router.navigate(['/cms/ingresar'], { queryParams: { aviso: this.text().done } });
    } catch (error) {
      this.error.set(
        apiErrorMessage(error, 'No se pudo guardar la contraseña. Inténtalo de nuevo.'),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
