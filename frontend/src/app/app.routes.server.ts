import { RenderMode, type ServerRoute } from '@angular/ssr';

/** DOC-15 §2: no-store en CMS, portal dinámico y HTML SSR. */
const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * Modo de renderizado por ruta:
 * - CMS: solo en el navegador (CSR). El servidor entrega la página base sin contenido.
 * - Portal: renderizado en el servidor en cada solicitud (SSR), sin caché.
 */
export const serverRoutes: ServerRoute[] = [
  { path: 'cms', renderMode: RenderMode.Client, headers: NO_STORE },
  { path: 'cms/**', renderMode: RenderMode.Client, headers: NO_STORE },
  { path: '', renderMode: RenderMode.Server, headers: NO_STORE },
  { path: '**', renderMode: RenderMode.Server, status: 404, headers: NO_STORE },
];
