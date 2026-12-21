import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { HealthService } from '../../../core/api/health.service';
import { AuthService } from '../../../core/auth/auth.service';

type ApiStatus = 'checking' | 'available' | 'unavailable';

/**
 * Panel técnico: comprueba la comunicación real con el backend (GET /api/v1/health)
 * y muestra la cuenta y los permisos efectivos que calcula la API (Fase 03).
 * Se ejecuta solo en el navegador (CSR). No es el diseño definitivo del CMS.
 */
@Component({
  selector: 'app-dashboard-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Panel de administración</h1>
    <p>Estado de la API:</p>
    <p role="status" data-testid="api-status" [attr.data-status]="status()">
      @switch (status()) {
        @case ('checking') {
          Comprobando…
        }
        @case ('available') {
          Disponible
        }
        @case ('unavailable') {
          No disponible
        }
      }
    </p>
    @if (auth.user(); as user) {
      <section aria-labelledby="cuenta-titulo">
        <h2 id="cuenta-titulo">Tu cuenta</h2>
        <p>{{ user.displayName }} ({{ user.email }})</p>
        <h3>Permisos efectivos</h3>
        <ul data-testid="permissions">
          @for (permission of user.permissions; track permission) {
            <li>
              <code>{{ permission }}</code>
            </li>
          } @empty {
            <li>Sin permisos asignados.</li>
          }
        </ul>
      </section>
    }
  `,
})
export class DashboardPage implements OnInit {
  private readonly health = inject(HealthService);
  protected readonly auth = inject(AuthService);
  protected readonly status = signal<ApiStatus>('checking');

  ngOnInit(): void {
    this.health.check().subscribe({
      next: () => {
        this.status.set('available');
      },
      error: () => {
        this.status.set('unavailable');
      },
    });
  }
}
