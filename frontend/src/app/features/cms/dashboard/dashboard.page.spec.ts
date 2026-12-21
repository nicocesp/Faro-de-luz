import { TestBed } from '@angular/core/testing';
import { Observable, of, throwError } from 'rxjs';
import { type HealthResponse, HealthService } from '../../../core/api/health.service';
import { DashboardPage } from './dashboard.page';

function render(check: () => Observable<HealthResponse>): HTMLElement {
  TestBed.configureTestingModule({
    imports: [DashboardPage],
    providers: [{ provide: HealthService, useValue: { check } }],
  });
  const fixture = TestBed.createComponent(DashboardPage);
  fixture.detectChanges();
  const status = (fixture.nativeElement as HTMLElement).querySelector('[data-testid="api-status"]');
  if (!(status instanceof HTMLElement)) throw new Error('No se encontró el estado de la API');
  return status;
}

describe('DashboardPage', () => {
  it('muestra "Disponible" cuando el backend responde ok', () => {
    const status = render(() => of({ status: 'ok' }));
    expect(status.dataset['status']).toBe('available');
    expect(status.textContent.trim()).toBe('Disponible');
  });

  it('muestra "No disponible" cuando la solicitud falla', () => {
    const status = render(() => throwError(() => new Error('sin conexión')));
    expect(status.dataset['status']).toBe('unavailable');
    expect(status.textContent.trim()).toBe('No disponible');
  });

  it('muestra "Comprobando…" mientras espera la respuesta', () => {
    const status = render(() => new Observable<HealthResponse>());
    expect(status.textContent.trim()).toBe('Comprobando…');
    expect(status.getAttribute('role')).toBe('status');
  });
});
