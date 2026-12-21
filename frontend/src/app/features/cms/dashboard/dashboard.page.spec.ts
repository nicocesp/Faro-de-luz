import { TestBed } from '@angular/core/testing';
import { Observable, of, throwError } from 'rxjs';
import { type HealthResponse, HealthService } from '../../../core/api/health.service';
import { signal } from '@angular/core';
import { type SessionUser, AuthService } from '../../../core/auth/auth.service';
import { DashboardPage } from './dashboard.page';

const user: SessionUser = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'editor@example.invalid',
  displayName: 'Editor sintético',
  role: 'EDITOR',
  permissions: ['media.use', 'news.edit'],
  expiresAt: '2026-12-21T20:00:00.000Z',
};

function render(check: () => Observable<HealthResponse>): HTMLElement {
  TestBed.configureTestingModule({
    imports: [DashboardPage],
    providers: [
      { provide: HealthService, useValue: { check } },
      // Ajuste de Fase 03: el panel muestra la cuenta y los permisos de la sesión.
      { provide: AuthService, useValue: { user: signal(user).asReadonly() } },
    ],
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

  it('muestra los permisos efectivos que entrega la API', () => {
    const status = render(() => of({ status: 'ok' }));
    const items = status.parentElement?.querySelectorAll('[data-testid="permissions"] li') ?? [];
    expect(Array.from(items).map((item) => item.textContent.trim())).toEqual([
      'media.use',
      'news.edit',
    ]);
  });
});
