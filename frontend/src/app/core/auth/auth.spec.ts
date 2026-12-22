import {
  HttpClient,
  HttpErrorResponse,
  HttpHeaders,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { authInterceptor } from './auth.interceptor';
import { safeReturnUrl } from './auth.guards';
import { AuthService, type SessionUser } from './auth.service';
import { characterCount, passwordLength } from '../../shared/forms/validators';
import { apiErrorMessage } from '../api/api-error-message';

export const SYNTHETIC_USER: SessionUser = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'admin@example.invalid',
  displayName: 'Admin sintético',
  role: 'ADMIN',
  permissions: ['audit.read', 'users.manage'],
  expiresAt: '2026-12-21T20:00:00.000Z',
};

function setup() {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(withInterceptors([authInterceptor])),
      provideHttpClientTesting(),
    ],
  });
  return {
    auth: TestBed.inject(AuthService),
    http: TestBed.inject(HttpTestingController),
    client: TestBed.inject(HttpClient),
  };
}

async function signIn(auth: AuthService, http: HttpTestingController): Promise<void> {
  const login = auth.login('admin@example.invalid', 'clave-sintetica');
  http.expectOne({ method: 'POST', url: '/api/v1/auth/login' }).flush(SYNTHETIC_USER);
  await vi.waitFor(() => {
    http.expectOne('/api/v1/auth/csrf').flush({ csrfToken: 'csrf-sintetico' });
  });
  await login;
}

describe('AuthService (estado de sesión en memoria)', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('ingresar guarda usuario y permisos de la API y el token CSRF solo en memoria', async () => {
    const { auth, http } = setup();
    const local = vi.spyOn(Storage.prototype, 'setItem');
    await signIn(auth, http);
    expect(auth.user()).toEqual(SYNTHETIC_USER);
    expect(auth.hasPermission('users.manage')).toBe(true);
    expect(auth.hasPermission('content.news.publish')).toBe(false);
    expect(auth.csrfToken()).toBe('csrf-sintetico');
    expect(local).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');
    local.mockRestore();
  });

  it('sin cookie válida (401 en /auth/me) queda sin sesión y no repite la consulta', async () => {
    const { auth, http } = setup();
    const first = auth.ensureSession();
    http.expectOne('/api/v1/auth/me').flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(await first).toBeNull();
    expect(await auth.ensureSession()).toBeNull();
    http.expectNone('/api/v1/auth/me');
  });

  it('consultas simultáneas comparten una sola solicitud a /auth/me', async () => {
    const { auth, http } = setup();
    const both = Promise.all([auth.ensureSession(), auth.ensureSession()]);
    http.expectOne('/api/v1/auth/me').flush(SYNTHETIC_USER);
    await vi.waitFor(() => {
      http.expectOne('/api/v1/auth/csrf').flush({ csrfToken: 'csrf-sintetico' });
    });
    expect(await both).toEqual([SYNTHETIC_USER, SYNTHETIC_USER]);
  });

  it('servidor inaccesible: no asume sesión y vuelve a intentarlo después', async () => {
    const { auth, http } = setup();
    const first = auth.ensureSession();
    http.expectOne('/api/v1/auth/me').error(new ProgressEvent('error'));
    expect(await first).toBeNull();
    const second = auth.ensureSession();
    http.expectOne('/api/v1/auth/me').flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(await second).toBeNull();
  });

  it('logout envía el token CSRF, sin cuerpo, y olvida la sesión', async () => {
    const { auth, http } = setup();
    await signIn(auth, http);
    const logout = auth.logout();
    const request = http.expectOne({ method: 'POST', url: '/api/v1/auth/logout' });
    expect(request.request.headers.get('X-CSRF-Token')).toBe('csrf-sintetico');
    expect(request.request.body).toBeNull();
    request.flush(null, { status: 204, statusText: 'No Content' });
    await logout;
    expect(auth.user()).toBeNull();
    expect(auth.csrfToken()).toBeNull();
  });

  it('cambiar la contraseña olvida la sesión local (la API revoca todas)', async () => {
    const { auth, http } = setup();
    await signIn(auth, http);
    const change = auth.changePassword('actual', 'nueva-clave-sintetica');
    const request = http.expectOne({ method: 'POST', url: '/api/v1/auth/password' });
    expect(request.request.body).toEqual({
      currentPassword: 'actual',
      newPassword: 'nueva-clave-sintetica',
    });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await change;
    expect(auth.user()).toBeNull();
  });

  it('las contraseñas viajan tal cual se escribieron (sin recortar espacios)', async () => {
    const { auth, http } = setup();
    const accept = auth.acceptInvitation('token-sintetico', '  frase con espacios  ');
    const request = http.expectOne('/api/v1/auth/invitations/accept');
    expect(request.request.body).toEqual({
      token: 'token-sintetico',
      password: '  frase con espacios  ',
    });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await accept;
  });
});

describe('authInterceptor', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('añade X-CSRF-Token a mutaciones de la API, no a lecturas ni a otros orígenes', async () => {
    const { auth, http, client } = setup();
    await signIn(auth, http);

    void firstValueFrom(client.get('/api/v1/cms/users'));
    expect(http.expectOne('/api/v1/cms/users').request.headers.has('X-CSRF-Token')).toBe(false);

    void firstValueFrom(client.patch('/api/v1/cms/users/x', {}));
    expect(http.expectOne('/api/v1/cms/users/x').request.headers.get('X-CSRF-Token')).toBe(
      'csrf-sintetico',
    );

    void firstValueFrom(client.post('https://otro.example/api/v1/x', {}));
    expect(
      http.expectOne('https://otro.example/api/v1/x').request.headers.has('X-CSRF-Token'),
    ).toBe(false);
  });

  it('un 401 con sesión abierta olvida la sesión y lleva a la pantalla de ingreso', async () => {
    const { auth, http, client } = setup();
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    await signIn(auth, http);
    const failed = firstValueFrom(client.get('/api/v1/auth/me')).catch((error: unknown) => error);
    http.expectOne('/api/v1/auth/me').flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(await failed).toBeInstanceOf(HttpErrorResponse);
    expect(auth.user()).toBeNull();
    expect(navigate).toHaveBeenCalledWith('/cms/ingresar');
  });
});

describe('utilidades de formularios y redirección', () => {
  it('cuenta caracteres como el backend (puntos de código, sin recortar)', () => {
    expect(characterCount('ñandú')).toBe(5);
    expect(characterCount('🙂🙂')).toBe(2);
    expect(characterCount('  a  ')).toBe(5);
    const validate = passwordLength(12, 128);
    const control = (value: string) => ({ value }) as never;
    expect(validate(control('a'.repeat(11)))).not.toBeNull();
    expect(validate(control('🙂'.repeat(12)))).toBeNull();
    expect(validate(control('a'.repeat(129)))).not.toBeNull();
  });

  it('mensajes de error: conexión, 429 con Retry-After y mensajes de la API', () => {
    expect(apiErrorMessage(new HttpErrorResponse({ status: 0 }), 'x')).toContain('conectar');
    expect(
      apiErrorMessage(
        new HttpErrorResponse({ status: 429, headers: new HttpHeaders({ 'Retry-After': '600' }) }),
        'x',
      ),
    ).toBe('Demasiados intentos. Espera 10 minutos e inténtalo de nuevo.');
    expect(
      apiErrorMessage(
        new HttpErrorResponse({
          status: 401,
          error: { code: 'INVALID_CREDENTIALS', message: 'Correo o contraseña incorrectos.' },
        }),
        'x',
      ),
    ).toBe('Correo o contraseña incorrectos.');
    expect(apiErrorMessage(new HttpErrorResponse({ status: 500 }), 'genérico')).toBe('genérico');
  });

  it('solo se vuelve a rutas internas del CMS', () => {
    expect(safeReturnUrl('/cms/cuenta/contrasena')).toBe('/cms/cuenta/contrasena');
    expect(safeReturnUrl('/cms')).toBe('/cms');
    expect(safeReturnUrl('https://malicioso.example')).toBe('/cms');
    expect(safeReturnUrl('//malicioso.example')).toBe('/cms');
    expect(safeReturnUrl('/cmsx')).toBe('/cms');
    expect(safeReturnUrl(undefined)).toBe('/cms');
  });
});
