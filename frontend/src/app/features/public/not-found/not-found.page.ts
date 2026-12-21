import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-not-found-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Página no encontrada</h1>
    <p><a routerLink="/">Volver al inicio</a></p>
  `,
})
export class NotFoundPage {}
