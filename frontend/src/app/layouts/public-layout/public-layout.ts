import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

/** Estructura del portal público (SSR). Diseño visual definitivo pendiente. */
@Component({
  selector: 'app-public-layout',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="skip-link" href="#contenido">Saltar al contenido</a>
    <header class="site-header">
      <nav aria-label="Navegación principal">
        <a routerLink="/" routerLinkActive="is-active" [routerLinkActiveOptions]="{ exact: true }"
          >Inicio</a
        >
        <a routerLink="/cms">Administración</a>
      </nav>
    </header>
    <main id="contenido" tabindex="-1">
      <router-outlet />
    </main>
  `,
})
export class PublicLayout {}
