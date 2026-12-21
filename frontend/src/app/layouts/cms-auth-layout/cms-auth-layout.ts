import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';

/** Estructura de las pantallas del CMS sin sesión (ingreso, recuperación, invitación). */
@Component({
  selector: 'app-cms-auth-layout',
  imports: [RouterOutlet, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="skip-link" href="#contenido">Saltar al contenido</a>
    <header class="site-header">
      <nav aria-label="Navegación del CMS">
        <a routerLink="/">Ver portal</a>
      </nav>
    </header>
    <main id="contenido" tabindex="-1" class="auth-main">
      <router-outlet />
    </main>
  `,
})
export class CmsAuthLayout {}
