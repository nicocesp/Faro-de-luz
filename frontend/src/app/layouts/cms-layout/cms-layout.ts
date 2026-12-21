import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';

/** Estructura del CMS (CSR). La sesión y los permisos llegan en la Fase 03. */
@Component({
  selector: 'app-cms-layout',
  imports: [RouterOutlet, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="skip-link" href="#contenido">Saltar al contenido</a>
    <header class="site-header">
      <nav aria-label="Navegación del CMS">
        <a routerLink="/cms">Panel</a>
        <a routerLink="/">Ver portal</a>
      </nav>
    </header>
    <main id="contenido" tabindex="-1">
      <router-outlet />
    </main>
  `,
})
export class CmsLayout {}
