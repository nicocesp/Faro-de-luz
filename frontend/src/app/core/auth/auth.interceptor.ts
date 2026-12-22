import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { API_BASE_URL } from '../api/api-base-url';
import { LOGIN_URL } from './auth.guards';
import { AuthService } from './auth.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Interceptor del CMS para la API propia:
 * - añade X-CSRF-Token a las mutaciones cuando hay sesión (el token está en memoria);
 * - si la API responde 401 a quien creía tener sesión (venció o fue revocada),
 *   olvida la sesión y lleva a la pantalla de ingreso.
 */
export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const baseUrl = inject(API_BASE_URL);
  if (!request.url.startsWith(`${baseUrl}/`)) return next(request);

  const auth = inject(AuthService);
  const router = inject(Router);
  const token = auth.csrfToken();
  const outgoing =
    token && !SAFE_METHODS.has(request.method)
      ? request.clone({ setHeaders: { 'X-CSRF-Token': token } })
      : request;

  return next(outgoing).pipe(
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse && error.status === 401 && auth.user() !== null) {
        auth.clear();
        void router.navigateByUrl(LOGIN_URL);
      }
      return throwError(() => error);
    }),
  );
};
