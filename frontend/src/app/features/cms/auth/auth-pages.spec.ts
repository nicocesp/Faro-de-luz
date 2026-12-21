import { provideHttpClient } from '@angular/common/http';
import { HttpErrorResponse } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthService } from '../../../core/auth/auth.service';
import { CMS_ROUTES } from '../cms.routes';

type AuthMock = Record<
  | 'ensureSession'
  | 'login'
  | 'requestRecovery'
  | 'completeRecovery'
  | 'acceptInvitation'
  | 'changePassword',
  ReturnType<typeof vi.fn>
>;

async function open(url: string, auth: Partial<AuthMock> = {}) {
  const mock = {
    ensureSession: vi.fn().mockResolvedValue(null),
    user: () => null,
    ...auth,
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'cms', children: CMS_ROUTES }], withComponentInputBinding()),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: AuthService, useValue: mock },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  const root = (): HTMLElement => {
    const element = harness.routeNativeElement;
    if (!element) throw new Error('No hay ruta renderizada');
    return element;
  };
  const input = (id: string) => root().querySelector<HTMLInputElement>(`#${id}`);
  const type = (id: string, value: string) => {
    const element = input(id);
    if (!element) throw new Error(`Falta el campo ${id}`);
    element.value = value;
    element.dispatchEvent(new Event('input'));
  };
  const submit = async () => {
    root().querySelector('form')?.dispatchEvent(new Event('submit'));
    await harness.fixture.whenStable();
    harness.detectChanges();
  };
  return { harness, root, input, type, submit, mock };
}

describe('pantallas de acceso del CMS', () => {
  it('ingreso: campos etiquetados, error de la API anunciado y contraseña borrada', async () => {
    const login = vi.fn().mockRejectedValue(
      new HttpErrorResponse({
        status: 401,
        error: { code: 'INVALID_CREDENTIALS', message: 'Correo o contraseña incorrectos.' },
      }),
    );
    const page = await open('/cms/ingresar', { login });
    expect(page.root().querySelector('h1')?.textContent).toBe('Iniciar sesión');
    expect(page.root().querySelector('label[for="email"]')?.textContent).toBe('Correo electrónico');
    expect(page.input('password')?.getAttribute('autocomplete')).toBe('current-password');

    page.type('email', 'admin@example.invalid');
    page.type('password', 'incorrecta');
    await page.submit();
    expect(login).toHaveBeenCalledWith('admin@example.invalid', 'incorrecta');
    expect(page.root().querySelector('[role="alert"]')?.textContent).toBe(
      'Correo o contraseña incorrectos.',
    );
    expect(page.input('password')?.value).toBe('');
  });

  it('ingreso: valida antes de enviar y marca los campos inválidos', async () => {
    const login = vi.fn();
    const page = await open('/cms/ingresar', { login });
    await page.submit();
    expect(login).not.toHaveBeenCalled();
    expect(page.input('email')?.getAttribute('aria-invalid')).toBe('true');
    expect(page.input('email')?.getAttribute('aria-describedby')).toBe('email-error');
  });

  it('ingreso correcto vuelve a la ruta pedida si es del CMS', async () => {
    const login = vi.fn().mockResolvedValue({});
    const page = await open('/cms/ingresar?volver=%2Fcms%2Fcuenta%2Fcontrasena', { login });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    page.type('email', 'admin@example.invalid');
    page.type('password', 'clave');
    await page.submit();
    expect(navigate).toHaveBeenCalledWith('/cms/cuenta/contrasena');
  });

  it('recuperación: el mensaje es el mismo exista o no la cuenta', async () => {
    const requestRecovery = vi.fn().mockResolvedValue(undefined);
    const page = await open('/cms/recuperar', { requestRecovery });
    page.type('email', 'quien-sea@example.invalid');
    await page.submit();
    expect(requestRecovery).toHaveBeenCalledWith('quien-sea@example.invalid');
    expect(page.root().querySelector('[role="status"]')?.textContent).toContain(
      'Si el correo corresponde a una cuenta activa',
    );
  });

  it('invitación: lee el token del fragmento, lo quita de la URL y exige confirmación', async () => {
    history.replaceState(null, '', '/cms/invitacion#token=tok_sintetico_abcdefghijklmnop');
    const acceptInvitation = vi.fn().mockResolvedValue(undefined);
    const page = await open('/cms/invitacion', { acceptInvitation });
    expect(location.hash).toBe('');
    expect(location.href).not.toContain('tok_sintetico');
    expect(page.root().querySelector('h1')?.textContent).toBe('Aceptar invitación');

    page.type('password', 'frase-larga-sintetica');
    page.type('confirmation', 'otra-frase-distinta');
    await page.submit();
    expect(acceptInvitation).not.toHaveBeenCalled();
    expect(page.root().querySelector('#confirmation-error')?.textContent).toBe(
      'Las contraseñas no coinciden.',
    );

    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    page.type('confirmation', 'frase-larga-sintetica');
    await page.submit();
    expect(acceptInvitation).toHaveBeenCalledWith(
      'tok_sintetico_abcdefghijklmnop',
      'frase-larga-sintetica',
    );
    expect(navigate).toHaveBeenCalledWith(['/cms/ingresar'], {
      queryParams: { aviso: 'invitacion' },
    });
  });

  it('recuperación sin token en el enlace: lo explica y no muestra el formulario', async () => {
    history.replaceState(null, '', '/cms/recuperar/nueva');
    const page = await open('/cms/recuperar/nueva');
    expect(page.root().querySelector('form')).toBeNull();
    expect(page.root().querySelector('[role="alert"]')?.textContent).toContain('no es válido');
  });

  it('recuperación: rechaza contraseñas nuevas de menos de 12 caracteres', async () => {
    history.replaceState(null, '', '/cms/recuperar/nueva#token=tok_sintetico_abcdefghijklmnop');
    const completeRecovery = vi.fn();
    const page = await open('/cms/recuperar/nueva', { completeRecovery });
    page.type('password', 'corta');
    page.type('confirmation', 'corta');
    await page.submit();
    expect(completeRecovery).not.toHaveBeenCalled();
    expect(page.input('password')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('cambio de contraseña: exige sesión (authGuard) antes de mostrarse', async () => {
    const page = await open('/cms/cuenta/contrasena');
    expect(TestBed.inject(Router).url).toBe('/cms/ingresar?volver=%2Fcms%2Fcuenta%2Fcontrasena');
    expect(page.root().querySelector('h1')?.textContent).toBe('Iniciar sesión');
  });
});
