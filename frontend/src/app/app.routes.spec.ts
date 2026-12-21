import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RenderMode } from '@angular/ssr';
import { routes } from './app.routes';
import { serverRoutes } from './app.routes.server';
import { authInterceptor } from './core/auth/auth.interceptor';

describe('rutas de la aplicación', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes, withComponentInputBinding()),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    http.verify();
  });

  const heading = () => harness.routeNativeElement?.querySelector('h1')?.textContent;

  it('navega del portal al CMS y de vuelta (Fase 03: el panel exige sesión)', async () => {
    await harness.navigateByUrl('/');
    expect(heading()).toBe('Faro de Luz');

    // Sin sesión: authGuard lleva a la pantalla de ingreso conservando el destino.
    const anonymous = harness.navigateByUrl('/cms');
    await vi
      .waitFor(() => http.expectOne('/api/v1/auth/me'))
      .then((req) => {
        req.flush(null, { status: 401, statusText: 'Unauthorized' });
      });
    await anonymous;
    expect(heading()).toBe('Iniciar sesión');
    expect(TestBed.inject(Router).url).toBe('/cms/ingresar?volver=%2Fcms');

    await harness.navigateByUrl('/');
    expect(TestBed.inject(Router).url).toBe('/');
  });

  it('con sesión válida muestra el panel', async () => {
    const navigation = harness.navigateByUrl('/cms');
    await vi
      .waitFor(() => http.expectOne('/api/v1/auth/me'))
      .then((req) => {
        req.flush({
          id: '00000000-0000-4000-8000-000000000001',
          email: 'admin@example.invalid',
          displayName: 'Admin sintético',
          role: 'ADMIN',
          permissions: ['users.manage'],
          expiresAt: '2026-12-21T20:00:00.000Z',
        });
      });
    await vi
      .waitFor(() => http.expectOne('/api/v1/auth/csrf'))
      .then((req) => {
        req.flush({ csrfToken: 'csrf-sintetico' });
      });
    await navigation;
    expect(heading()).toBe('Panel de administración');
    http.match('/api/v1/health').forEach((req) => {
      req.flush({ status: 'ok' });
    });
  });

  it('muestra la página no encontrada para rutas desconocidas', async () => {
    await harness.navigateByUrl('/ruta-inexistente');
    expect(heading()).toBe('Página no encontrada');
  });
});

describe('modo de renderizado en el servidor', () => {
  const modeOf = (path: string) => serverRoutes.find((route) => route.path === path)?.renderMode;

  it('el CMS se renderiza solo en el navegador (CSR)', () => {
    expect(modeOf('cms')).toBe(RenderMode.Client);
    expect(modeOf('cms/**')).toBe(RenderMode.Client);
  });

  it('el portal público se renderiza en el servidor (SSR) en cada solicitud', () => {
    expect(modeOf('')).toBe(RenderMode.Server);
    expect(modeOf('**')).toBe(RenderMode.Server);
  });

  it('ninguna ruta se prerenderiza: el contenido publicado cambia sin desplegar', () => {
    expect(serverRoutes.every((route) => route.renderMode !== RenderMode.Prerender)).toBe(true);
  });
});
