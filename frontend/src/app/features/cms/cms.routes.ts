import type { Routes } from '@angular/router';
import { CmsLayout } from '../../layouts/cms-layout/cms-layout';

/** Rutas del CMS administrativo (solo CSR). Los módulos editoriales llegan en fases posteriores. */
export const CMS_ROUTES: Routes = [
  {
    path: '',
    component: CmsLayout,
    children: [
      {
        path: '',
        title: 'Panel | CMS Faro de Luz',
        loadComponent: () => import('./dashboard/dashboard.page').then((m) => m.DashboardPage),
      },
    ],
  },
];
