import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RenderMode } from '@angular/ssr';
import { routes } from './app.routes';
import { serverRoutes } from './app.routes.server';

describe('rutas de la aplicación', () => {
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    });
    harness = await RouterTestingHarness.create();
  });

  const heading = () => harness.routeNativeElement?.querySelector('h1')?.textContent;

  it('navega del portal al CMS y de vuelta', async () => {
    await harness.navigateByUrl('/');
    expect(heading()).toBe('Faro de Luz');

    await harness.navigateByUrl('/cms');
    expect(heading()).toBe('Panel de administración');

    await harness.navigateByUrl('/');
    expect(TestBed.inject(Router).url).toBe('/');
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
