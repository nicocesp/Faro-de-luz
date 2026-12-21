import type { Routes } from '@angular/router';
import { PublicLayout } from './layouts/public-layout/public-layout';

/**
 * Rutas raíz. El portal público se renderiza en el servidor (SSR) y el CMS se
 * carga de forma diferida y solo en el navegador (CSR); ver app.routes.server.ts.
 */
export const routes: Routes = [
  {
    path: 'cms',
    loadChildren: () => import('./features/cms/cms.routes').then((m) => m.CMS_ROUTES),
  },
  {
    path: '',
    component: PublicLayout,
    children: [
      {
        path: '',
        title: 'Inicio | Faro de Luz',
        loadComponent: () => import('./features/public/home/home.page').then((m) => m.HomePage),
      },
      {
        path: '**',
        title: 'Página no encontrada | Faro de Luz',
        loadComponent: () =>
          import('./features/public/not-found/not-found.page').then((m) => m.NotFoundPage),
      },
    ],
  },
];
