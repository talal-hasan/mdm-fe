import { Routes } from '@angular/router';
import { authGuard } from './core/auth/auth-guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./core/layout/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'inventory' },

      // { path: '', pathMatch: 'full', loadComponent: () => import('./features/system/placeholder').then(m => m.Placeholder) },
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
        data: { roles: ['request.view.own', 'request.view.all'] },
        loadComponent: () => import('./features/requested-items/requested-items').then((m) => m.RequestedItems),
      },
      {
        path: 'master-data',
        canActivate: [authGuard],
        data: { roles: ['masterdata.manage'] },
        loadComponent: () => import('./features/master-data/master-data').then((m) => m.MasterData),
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