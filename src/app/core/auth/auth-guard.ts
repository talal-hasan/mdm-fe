import { inject } from '@angular/core';
import {
  ActivatedRouteSnapshot,
  CanActivateFn,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { AuthGuardData, createAuthGuard } from 'keycloak-angular';
import { Permission } from './permission';
import { environment } from '../../../environments/environment';

const check = async (
  route: ActivatedRouteSnapshot,
  _state: RouterStateSnapshot,
  auth: AuthGuardData,
): Promise<boolean | UrlTree> => {
  const router = inject(Router);
  const perms = inject(Permission);

  if (!auth.authenticated) {
    return router.parseUrl('/');
  }

  const required: string[] = route.data['roles'] ?? [];
  // if (required.length && !required.every((r) => perms.can(r))) {
  //   return router.parseUrl('/forbidden');
  // }
  if (required.length && !perms.canAny(required)) {
    return router.parseUrl('/forbidden');
  }
  return true;
};

const kcGuard = createAuthGuard<CanActivateFn>(check);

export const authGuard: CanActivateFn = (route, state) =>
  environment.authEnabled ? kcGuard(route, state) : true;