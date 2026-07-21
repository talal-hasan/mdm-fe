import { Injectable, computed, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { AuthService } from './auth';

@Injectable({ providedIn: 'root' })
export class Permission {
  private readonly auth = inject(AuthService);

  readonly roles = environment.authEnabled ? this.auth.roles : () => DEV_ROLES;
  readonly username = environment.authEnabled ? this.auth.username : () => 'dev';
  // NOTE: no true employeeCode claim exists in the token — username
  // (preferred_username) is the closest available identifier and is used
  // as a stand-in wherever an employeeCode is required by an API.
  readonly fullName = environment.authEnabled ? this.auth.fullName : () => 'Dev User';

  // Derived from a source:<erpSource> role (e.g. source:oracle,
  // source:datatex-apparel) — not a token claim, since Keycloak isn't
  // configured with a custom attribute/mapper for this. null means
  // unrestricted: no source role assigned (or auth disabled, e.g. local
  // dev) — callers should treat that as "let the user choose freely",
  // not as a specific source.
  readonly source = computed<string | null>(() => {
    if (!environment.authEnabled) return null;
    const role = this.roles().find((r) => r.startsWith('source:'));
    return role ? role.slice('source:'.length) : null;
  });

  can(p: string): boolean {
    if (!environment.authEnabled) return true;
    return this.auth.roles().includes(p);
  }

  canAny(permissions: string[]): boolean {
    if (!environment.authEnabled) return true;
    const owned = this.auth.roles();
    return permissions.some((p) => owned.includes(p));
  }
}

// Added masterdata.create/submit/approve for the staging-LOV workflow —
// segregated from masterdata.manage (page access) so create/submit/approve
// can be assigned to different people if needed.
const DEV_ROLES = [
  'item.view',
  'item.create.ECRU',
  'masterdata.manage',
  'masterdata.create',
  'masterdata.submit',
  'masterdata.approve',
  'request.view.all',
  'item.approve.L1',
];
