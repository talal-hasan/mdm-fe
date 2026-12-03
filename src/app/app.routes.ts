import { Routes } from '@angular/router';
import { authGuard } from './core/auth/auth-guard';
import { CMS_ROLES, YARN_ROLES } from './core/auth/permission';
import { SECTIONS, homeRedirect } from './core/auth/sections';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./features/login/login').then((m) => m.Login),
  },
  {
    path: '',
    loadComponent: () => import('./core/layout/shell').then((m) => m.Shell),
    children: [
      // Each user lands on the first screen their roles open -- see
      // core/auth/sections.ts.
      { path: '', pathMatch: 'full', redirectTo: homeRedirect },

      {
        path: 'inventory',
        canActivate: [authGuard],
        // CMS item roles earn access to this shared route — it's what
        // renders the CMS inventory list once sourceCtx picks 'cms'. A LOV
        // requester alone is not let in: the API refuses them items.
        data: { roles: SECTIONS.inventory.roles },
        loadComponent: () => import('./features/inventory/inventory-list').then((m) => m.InventoryList),
      },
      {
        path: 'inventory/new',
        canActivate: [authGuard],
        data: {
          roles: [
            'item.create.ECRU',
            'item.create.DYED',
            'item.create.TWISTING',
            'item.create.COVERING',
            // Requestors (and admin) only: an approver has nothing to do
            // in the wizard. Which system's forms they get is decided there.
            ...YARN_ROLES.requestors,
            ...CMS_ROLES.create,
          ],
        },
        loadComponent: () => import('./features/item-wizard/item-wizard').then((m) => m.ItemWizard),
      },
      {
        path: 'requested',
        canActivate: [authGuard],
        data: { roles: SECTIONS.requested.roles },
        loadComponent: () => import('./features/requested-items/requested-items').then((m) => m.RequestedItems),
      },
      {
        path: 'master-data',
        canActivate: [authGuard],
        data: { roles: SECTIONS.masterData.roles },
        loadComponent: () => import('./features/master-data/master-data').then((m) => m.MasterData),
      },
      {
        path: 'approvals',
        canActivate: [authGuard],
        data: { roles: SECTIONS.approvals.roles, title: 'Approvals' },
        loadComponent: () => import('./features/system/approvals-route').then((m) => m.ApprovalsRoute),
      },
    ],
  },
  {
    path: 'forbidden',
    loadComponent: () => import('./features/system/forbidden').then((m) => m.Forbidden),
  },
  { path: '**', redirectTo: '' },
];
