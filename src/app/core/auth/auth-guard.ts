import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth';
import { Permission } from './permission';
import { homeSection } from './sections';
import { environment } from '../../../environments/environment';

export const authGuard: CanActivateFn = (route, state) => {
  if (!environment.authEnabled) return true;

  const auth = inject(AuthService);
  const router = inject(Router);
  const perms = inject(Permission);

  console.log('[authGuard]', {
  url: state.url,
  isAuthenticated: auth.isAuthenticated(),
  authRoles: auth.roles(),
  permsRoles: perms.roles(),
  required: route.data['roles'] ?? [],
  canAny: perms.canAny(route.data['roles'] ?? []),
});

  if (!auth.isAuthenticated()) {
    return router.createUrlTree(['/login'], { queryParams: { redirect: state.url } });
  }

  const required: string[] = route.data['roles'] ?? [];
  if (required.length && !perms.canAny(required)) {
    // Send them to a screen they can open, if there is one, rather than a
    // dead end -- e.g. a LOV requester following an /inventory link ends
    // up on Master data.
    const home = homeSection(perms);
    return router.parseUrl(home && home.link !== state.url ? home.link : '/forbidden');
  }
  return true;
};
