import { DOCUMENT } from '@angular/common';
import { inject } from '@angular/core';

/**
 * Lee el token de un enlace de invitación o recuperación. El correo lo envía en
 * el fragmento (`#token=…`), que el navegador nunca manda al servidor ni a los
 * registros; tras leerlo se borra de la barra de direcciones y del historial.
 * Debe llamarse en un contexto de inyección (constructor o inicializador de campo).
 */
export function takeFragmentToken(): string | null {
  const document = inject(DOCUMENT);
  const view = document.defaultView;
  if (!view) return null;
  const { location, history } = view;
  const token = new URLSearchParams(location.hash.replace(/^#/, '')).get('token');
  if (location.hash) {
    history.replaceState(history.state, '', location.pathname + location.search);
  }
  return token && /^[\w-]{20,200}$/.test(token) ? token : null;
}
