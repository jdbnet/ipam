import { Routes } from '@angular/router';
import { authGuard } from './core/auth-guard';
import { unsavedGuard } from './shared/unsaved';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./pages/login/login').then((m) => m.Login),
  },
  {
    path: 'verify-2fa',
    loadComponent: () => import('./pages/verify2fa/verify2fa').then((m) => m.Verify2fa),
  },
  {
    path: 'setup-2fa',
    loadComponent: () => import('./pages/setup2fa/setup2fa').then((m) => m.Setup2fa),
  },
  {
    path: 'sso/callback',
    loadComponent: () => import('./pages/sso-callback/sso-callback').then((m) => m.SsoCallback),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/shell/shell').then((m) => m.Shell),
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/dashboard/dashboard').then((m) => m.Dashboard),
      },
      {
        path: 'subnets',
        loadComponent: () => import('./pages/subnets/subnets').then((m) => m.Subnets),
      },
      {
        path: 'subnets/manage',
        redirectTo: 'subnets',
      },
      {
        path: 'subnets/:id/dhcp',
        redirectTo: 'subnets/:id',
      },
      {
        path: 'subnets/:id',
        canDeactivate: [unsavedGuard],
        loadComponent: () => import('./pages/subnet-detail/subnet-detail').then((m) => m.SubnetDetail),
      },
      {
        path: 'devices',
        loadComponent: () => import('./pages/devices/devices').then((m) => m.Devices),
      },
      {
        path: 'devices/:id',
        canDeactivate: [unsavedGuard],
        loadComponent: () => import('./pages/device-detail/device-detail').then((m) => m.DeviceDetail),
      },
      {
        path: 'racks',
        loadComponent: () => import('./pages/racks/racks').then((m) => m.Racks),
      },
      {
        path: 'racks/:id',
        loadComponent: () => import('./pages/rack-detail/rack-detail').then((m) => m.RackDetail),
      },
      { path: 'search', redirectTo: '' },
      {
        path: 'tags',
        loadComponent: () => import('./pages/tags/tags').then((m) => m.Tags),
      },
      { path: 'device-types', redirectTo: 'devices' },
      {
        path: 'custom-fields',
        loadComponent: () => import('./pages/custom-fields/custom-fields').then((m) => m.CustomFields),
      },
      { path: 'bulk', redirectTo: 'devices' },
      {
        path: 'audit',
        loadComponent: () => import('./pages/audit/audit').then((m) => m.Audit),
      },
      { path: 'admin', redirectTo: 'subnets' },
      {
        path: 'users',
        loadComponent: () => import('./pages/users/users').then((m) => m.Users),
      },
      {
        path: 'settings',
        loadComponent: () => import('./pages/settings/settings').then((m) => m.Settings),
      },
      {
        path: 'account',
        loadComponent: () => import('./pages/account/account').then((m) => m.Account),
      },
    ],
  },
];
