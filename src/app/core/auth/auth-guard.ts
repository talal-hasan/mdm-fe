import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth';
import { Permission } from './permission';
import { environment } from '../../../environments/environment';

export const authGuard: CanActivateFn = (route, state) => {
  if (!environment.authEnabled) return true;

  const auth = inject(AuthService);
  const router = inject(Router);
  const perms = inject(Permission);

  if (!auth.isAuthenticated()) {
    return router.createUrlTree(['/login'], { queryParams: { redirect: state.url } });
  }

  const required: string[] = route.data['roles'] ?? [];
  if (required.length && !perms.canAny(required)) {
    return router.parseUrl('/forbidden');
  }
  return true;
};