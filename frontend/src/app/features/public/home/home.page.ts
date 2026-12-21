import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * Página de inicio técnica de la Fase 01: verifica el renderizado en el
 * servidor. El contenido real del portal llega con el módulo público.
 */
@Component({
  selector: 'app-home-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Faro de Luz</h1>
    <p data-testid="ssr-marker">Portal público en construcción.</p>
  `,
})
export class HomePage {}
