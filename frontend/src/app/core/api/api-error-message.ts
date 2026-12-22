import { HttpErrorResponse } from '@angular/common/http';

/**
 * Mensaje para el usuario a partir de un error de la API. La API ya responde en
 * español y sin detalles sensibles; aquí solo se cubren conexión y límites.
 */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof HttpErrorResponse)) return fallback;
  if (error.status === 0) return 'No se pudo conectar con el servidor. Inténtalo de nuevo.';
  if (error.status === 429) {
    const seconds = Number(error.headers.get('Retry-After'));
    const minutes = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds / 60) : 15;
    return `Demasiados intentos. Espera ${String(minutes)} ${minutes === 1 ? 'minuto' : 'minutos'} e inténtalo de nuevo.`;
  }
  const body = error.error as { message?: unknown } | null;
  if (error.status >= 400 && error.status < 500 && typeof body?.message === 'string') {
    return body.message;
  }
  return fallback;
}
