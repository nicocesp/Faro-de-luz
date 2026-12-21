import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';

const ROLE_NAMES = { OWNER: 'Propietario', ADMIN: 'Administrador', EDITOR: 'Editor' } as const;

/** Estructura del CMS con sesión (CSR). El diseño definitivo del CMS llega en fases posteriores. */
@Component({
  selector: 'app-cms-layout',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="skip-link" href="#contenido">Saltar al contenido</a>
    <header class="site-header">
      <nav aria-label="Navegación del CMS">
        <a
          routerLink="/cms"
          routerLinkActive="is-active"
          [routerLinkActiveOptions]="{ exact: true }"
          >Panel</a
        >
        <a routerLink="/cms/cuenta/contrasena" routerLinkActive="is-active">Cambiar contraseña</a>
        <a routerLink="/">Ver portal</a>
      </nav>
      @if (auth.user(); as user) {
        <div class="session">
          <span data-testid="session-user">{{ user.displayName }} · {{ roleName(user.role) }}</span>
          <button type="button" (click)="logout()" [disabled]="leaving()">Cerrar sesión</button>
        </div>
      }
    </header>
    <main id="contenido" tabindex="-1">
      <router-outlet />
    </main>
  `,
})
export class CmsLayout {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly leaving = signal(false);

  protected roleName(role: keyof typeof ROLE_NAMES): string {
    return ROLE_NAMES[role];
  }

  protected async logout(): Promise<void> {
    this.leaving.set(true);
    try {
      await this.auth.logout();
    } catch {
      // La sesión en memoria ya se olvidó; si la API no respondió, la cookie vence sola (8 h).
    } finally {
      this.leaving.set(false);
    }
    await this.router.navigate(['/cms/ingresar'], { queryParams: { aviso: 'salida' } });
  }
}
