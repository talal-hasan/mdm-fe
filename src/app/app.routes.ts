import { Routes } from '@angular/router';
import { authGuard } from './core/auth/auth-guard';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'inventory' },
  {
    path: 'inventory',
    canActivate: [authGuard],
    data: { roles: ['item.view'] },
    loadComponent: () => import('./features/inventory/inventory-list').then((m) => m.InventoryList),
  },
  {
    path: 'forbidden',
    loadComponent: () => import('./features/system/forbidden').then((m) => m.Forbidden),
  },
  { path: '**', redirectTo: 'inventory' },
];