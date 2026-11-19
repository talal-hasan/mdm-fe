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
  //
  // CMS is a special case: its users carry no source:cms realm role today
  // (their token currently comes back with realm_access:null even though
  // source:cms IS assigned in Keycloak — a client-scope/mapper problem on
  // the mdm-web client, not something fixable here). Rather than block
  // every CMS screen on that being fixed, holding ANY CMS_* client role is
  // treated as an implicit source:cms — an explicit source:* role still
  // wins if present, matching the "explicit beats inferred" rule the rest
  // of this scheme already follows.
  readonly source = computed<string | null>(() => {
    if (!environment.authEnabled) return null;
    const owned = this.roles();
    const role = owned.find((r) => r.startsWith('source:'));
    if (role) return role.slice('source:'.length);
    if (owned.some((r) => CMS_ROLES.any.includes(r))) return 'cms';
    return null;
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

/**
 * CMS (Dyes & Chemicals) role groups, each a list of role strings that
 * satisfy that permission — checked with `perms.canAny(CMS_ROLES.x)`.
 *
 * Two naming schemes are listed side by side on purpose:
 *  - item.create.CMS / cms.item.verify / cms.item.approve / cms.lov.manage
 *    — realm roles, per the original plan (create per-permission realm
 *    roles, assign directly to users).
 *  - CMS_CODE_REQUESTOR / CMS_VERIFIER / CMS_APPROVER / CMS_LOV_REQUESTOR /
 *    CMS_ADMIN — what actually got built in Keycloak: client roles on the
 *    "mdm-cms-service" resource-server client, assigned via groups
 *    (cms-code-requestors, cms-verifiers, cms-approvers,
 *    cms-lov-requestors, cms-admins).
 * Either satisfies the check, so this works regardless of which scheme a
 * given Keycloak realm ends up using — no code change needed if the two
 * ever get reconciled into just one.
 */
export const CMS_ROLES = {
  create: ['item.create.CMS', 'CMS_CODE_REQUESTOR', 'CMS_ADMIN', 'cms.admin'],
  verify: ['cms.item.verify', 'CMS_VERIFIER', 'CMS_ADMIN', 'cms.admin'],
  approve: ['cms.item.approve', 'CMS_APPROVER', 'CMS_ADMIN', 'cms.admin'],
  lovManage: ['cms.lov.manage', 'CMS_LOV_REQUESTOR', 'CMS_ADMIN', 'cms.admin'],
  // Anyone who works on inventory items: requesting, verifying or
  // approving them. Gates the item screens (Inventory, Requested items,
  // Banned chemicals). A LOV requester alone is NOT in here -- the backend
  // answers 403 to their inventory-item calls, so those screens would only
  // ever show an error.
  items: [] as string[],
  // Any CMS role at all — "this person works in the CMS module in some
  // capacity". Gates Master data (verifiers and approvers act on LOV
  // requests too) and infers source:cms — see `source` above.
  any: [] as string[],
};
CMS_ROLES.items = [...new Set([...CMS_ROLES.create, ...CMS_ROLES.verify, ...CMS_ROLES.approve])];
CMS_ROLES.any = [...new Set([...CMS_ROLES.items, ...CMS_ROLES.lovManage])];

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
  // CMS_ADMIN alone covers every CMS_ROLES.* check (see above) — enough
  // for full CMS access in local/authEnabled=false dev.
  'CMS_ADMIN',
];
