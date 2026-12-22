import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { apiErrorMessage } from './api-error-message';

describe('apiErrorMessage', () => {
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
});
