import { Routes } from '@angular/router';
import { authGuard } from './core/auth/auth-guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./core/layout/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'inventory' },
      {
        path: 'inventory',
        canActivate: [authGuard],
        data: { roles: ['item.view'] },
        loadComponent: () => import('./features/inventory/inventory-list').then((m) => m.InventoryList),
      },
      {
        path: 'inventory/new',
        canActivate: [authGuard],
        data: { roles: ['item.create.ECRU', 'item.create.DYED', 'item.create.TWISTING', 'item.create.COVERING'] },
        loadComponent: () => import('./features/item-wizard/item-wizard').then((m) => m.ItemWizard),
      },
      {
        path: 'requested',
        canActivate: [authGuard],
        data: { roles: ['request.view.own', 'request.view.all'], title: 'Requested items' },
        loadComponent: () => import('./features/system/placeholder').then((m) => m.Placeholder),
      },
      {
        path: 'master-data',
        canActivate: [authGuard],
        data: { roles: ['masterdata.manage'], title: 'Master data' },
        loadComponent: () => import('./features/system/placeholder').then((m) => m.Placeholder),
      },
      {
        path: 'approvals',
        canActivate: [authGuard],
        data: { roles: ['item.approve.L1', 'item.approve.L2', 'item.approve.steward'], title: 'Approvals' },
        loadComponent: () => import('./features/system/placeholder').then((m) => m.Placeholder),
      },
    ],
  },
  {
    path: 'forbidden',
    loadComponent: () => import('./features/system/forbidden').then((m) => m.Forbidden),
  },
  { path: '**', redirectTo: '' },
];