import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { HealthService } from '../../../core/api/health.service';

type ApiStatus = 'checking' | 'available' | 'unavailable';

/**
 * Panel técnico de la Fase 01: comprueba la comunicación real con el backend
 * mediante GET /api/v1/health. Se ejecuta solo en el navegador (CSR).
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
  `,
})
export class DashboardPage implements OnInit {
  private readonly health = inject(HealthService);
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
