import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

export const LOGIN_URL = '/cms/ingresar';

/** Solo se vuelve a rutas internas del CMS (evita redirecciones abiertas). */
export function safeReturnUrl(value: unknown): string {
  return typeof value === 'string' && /^\/cms(?:[/?#]|$)/.test(value) && !value.startsWith('//')
    ? value
    : '/cms';
}

/** Protege el CMS: sin sesión válida se va a la pantalla de ingreso. */
export const authGuard: CanActivateFn = async (_route, state) => {
  const router = inject(Router);
  const user = await inject(AuthService).ensureSession();
  return user ? true : router.createUrlTree([LOGIN_URL], { queryParams: { volver: state.url } });
};

/** Quien ya tiene sesión no necesita la pantalla de ingreso. */
export const guestGuard: CanActivateFn = async () => {
  const router = inject(Router);
  const user = await inject(AuthService).ensureSession();
  return user ? router.createUrlTree(['/cms']) : true;
};
