import type { Routes } from '@angular/router';
import { authGuard, guestGuard } from '../../core/auth/auth.guards';
import { CmsAuthLayout } from '../../layouts/cms-auth-layout/cms-auth-layout';
import { CmsLayout } from '../../layouts/cms-layout/cms-layout';

/**
 * Rutas del CMS administrativo (solo CSR). Las pantallas sin sesión usan su
 * propia estructura; el resto exige sesión (authGuard). El grupo con sesión va
 * primero: un grupo de ruta vacía coincide con /cms aunque ningún hijo lo haga.
 * Los módulos editoriales llegan en fases posteriores.
 */
export const CMS_ROUTES: Routes = [
  {
    path: '',
    component: CmsLayout,
    canActivate: [authGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'Panel | CMS Faro de Luz',
        loadComponent: () => import('./dashboard/dashboard.page').then((m) => m.DashboardPage),
      },
      {
        path: 'cuenta/contrasena',
        title: 'Cambiar contraseña | CMS Faro de Luz',
        loadComponent: () =>
          import('./account/change-password.page').then((m) => m.ChangePasswordPage),
      },
    ],
  },
  {
    path: '',
    component: CmsAuthLayout,
    children: [
      {
        path: 'ingresar',
        title: 'Iniciar sesión | CMS Faro de Luz',
        canActivate: [guestGuard],
        loadComponent: () => import('./auth/login.page').then((m) => m.LoginPage),
      },
      {
        path: 'recuperar',
        pathMatch: 'full',
        title: 'Recuperar acceso | CMS Faro de Luz',
        loadComponent: () =>
          import('./auth/recovery-request.page').then((m) => m.RecoveryRequestPage),
      },
      {
        path: 'recuperar/nueva',
        title: 'Crear una contraseña nueva | CMS Faro de Luz',
        data: { mode: 'recovery' },
        loadComponent: () => import('./auth/set-password.page').then((m) => m.SetPasswordPage),
      },
      {
        path: 'invitacion',
        title: 'Aceptar invitación | CMS Faro de Luz',
        data: { mode: 'invitation' },
        loadComponent: () => import('./auth/set-password.page').then((m) => m.SetPasswordPage),
      },
    ],
  },
];
