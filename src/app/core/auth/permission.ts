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

  /**
   * Every source this user may work in, or null for "unrestricted" (no role
   * says otherwise, or auth is disabled, e.g. local dev) — callers treat
   * null as "let the user choose freely", not as a specific source.
   *
   * Three schemes feed it, strongest first:
   *  1. YARN_* client roles (mdm-yarn-service): the Oracle roles open
   *     'oracle', the Datatex roles 'datatex-apparel', and YARN_ADMIN both.
   *     Oracle and Datatex stay independent -- holding one never opens the
   *     other. CMS roles, if also held, add 'cms' (see below).
   *  2. The older source:<erpSource> realm role (source:oracle,
   *     source:datatex-apparel): a user with only that is locked to it, as
   *     before. Ignored once YARN_* source roles exist -- those are the
   *     authorisation now, and a stale source role must not narrow them.
   *  3. CMS: its users carry no source:cms realm role today (their token
   *     comes back with realm_access:null even though source:cms IS
   *     assigned in Keycloak -- a client-scope/mapper problem on the mdm-web
   *     client, not fixable here). Rather than block every CMS screen on
   *     that, holding ANY CMS_* client role is treated as an implicit
   *     source:cms.
   *
   * A YARN_SUSTAINABILITY_MANAGER alone opens no source: they manage shared
   * master data and may look at it in either system, so they stay
   * unrestricted.
   */
  readonly sources = computed<string[] | null>(() => {
    if (!environment.authEnabled) return null;
    const owned = this.roles();
    const has = (r: string) => owned.includes(r);
    const admin = has(YARN_ROLES.admin);
    const hasCms = owned.some((r) => CMS_ROLES.any.includes(r));

    const yarn: string[] = [];
    if (admin || has(YARN_ROLES.oracleRequestor) || has(YARN_ROLES.oracleApprover)) yarn.push('oracle');
    if (admin || has(YARN_ROLES.datatexRequestor) || has(YARN_ROLES.datatexApprover)) yarn.push('datatex-apparel');
    if (yarn.length) return hasCms ? [...yarn, 'cms'] : yarn;

    const role = owned.find((r) => r.startsWith('source:'));
    if (role) return [role.slice('source:'.length)];
    if (hasCms) return ['cms'];
    return null;
  });

  /** The one source this user is locked to, or null when they may use
   *  several (or any). Kept for callers that only care about the lock. */
  readonly source = computed<string | null>(() => {
    const s = this.sources();
    return s && s.length === 1 ? s[0] : null;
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
 * Yarn/Core roles: client roles on the "mdm-yarn-service" resource server,
 * assigned to users through Keycloak groups. AuthService merges every
 * client's roles, so they arrive here with no extra plumbing.
 *
 * Oracle and Datatex are independent: a requestor of one cannot act in the
 * other, and a requestor cannot approve. YARN_ADMIN covers everything.
 * These checks only decide what the UI offers -- the Core service enforces
 * the real rules.
 */
export const YARN_ROLES = {
  admin: 'YARN_ADMIN',
  oracleRequestor: 'YARN_ORACLE_REQUESTOR',
  oracleApprover: 'YARN_ORACLE_APPROVER',
  datatexRequestor: 'YARN_DATATEX_REQUESTOR',
  datatexApprover: 'YARN_DATATEX_APPROVER',
  sustainability: 'YARN_SUSTAINABILITY_MANAGER',
  /** Create / edit / submit items and LOV requests. */
  requestors: [] as string[],
  /** Approve / reject items and LOV requests. */
  approvers: [] as string[],
  /** Anyone who works on items (opens Inventory and Requested items). */
  items: [] as string[],
  /** Any Yarn role at all (opens Master data). */
  any: [] as string[],
};
YARN_ROLES.requestors = [YARN_ROLES.admin, YARN_ROLES.oracleRequestor, YARN_ROLES.datatexRequestor];
YARN_ROLES.approvers = [YARN_ROLES.admin, YARN_ROLES.oracleApprover, YARN_ROLES.datatexApprover];
YARN_ROLES.items = [...new Set([...YARN_ROLES.requestors, ...YARN_ROLES.approvers])];
YARN_ROLES.any = [...YARN_ROLES.items, YARN_ROLES.sustainability];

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
  verify: ['cms.item.verify', 'CMS_VERIFIER', 'CMS_CODE_VERIFIER', 'CMS_ADMIN', 'cms.admin'],
  approve: ['cms.item.approve', 'CMS_APPROVER', 'CMS_ADMIN', 'cms.admin'],
  // LOV-only verifier / approver (Keycloak CMS_LOV_VERIFIER / CMS_LOV_APPROVER):
  // act on Master data LOV requests but, like a LOV requester, have no
  // inventory-item access -- so they are NOT part of verify/approve above,
  // which feed the item screens.
  lovVerify: ['cms.item.verify', 'CMS_VERIFIER', 'CMS_LOV_VERIFIER', 'CMS_ADMIN', 'cms.admin'],
  lovApprove: ['cms.item.approve', 'CMS_APPROVER', 'CMS_LOV_APPROVER', 'CMS_ADMIN', 'cms.admin'],
  lovManage: ['cms.lov.manage', 'CMS_LOV_REQUESTOR', 'CMS_ADMIN', 'cms.admin'],
  // PPC publishers (Keycloak group cms-ppc-publishers): read-only on items
  // and Master data, whose one job is to send approved items and LOV values
  // to Oracle and Datatex. They hold no create/verify/approve role.
  ppcPublish: ['CMS_PPC_PUBLISHER', 'cms.ppc.publish', 'CMS_ADMIN', 'cms.admin'],
  // Who sees the Sync Oracle / Sync Datatex controls on items and LOV values:
  // publishers, plus the LOV requesters who already had them.
  lovSync: [] as string[],
  // Who works the request workflow (create / verify / approve). Gates
  // Approvals -- a publisher has nothing to decide there.
  workflow: [] as string[],
  // Anyone who works on inventory items: requesting, verifying, approving
  // or publishing them. Gates the item screens (Inventory, Requested items,
  // Banned chemicals). A LOV requester alone is NOT in here -- the backend
  // answers 403 to their inventory-item calls, so those screens would only
  // ever show an error.
  items: [] as string[],
  // Any CMS role at all — "this person works in the CMS module in some
  // capacity". Gates Master data (verifiers and approvers act on LOV
  // requests too) and infers source:cms — see `source` above.
  any: [] as string[],
};
CMS_ROLES.workflow = [...new Set([...CMS_ROLES.create, ...CMS_ROLES.verify, ...CMS_ROLES.approve])];
CMS_ROLES.items = [...new Set([...CMS_ROLES.workflow, ...CMS_ROLES.ppcPublish])];
CMS_ROLES.lovSync = [...new Set([...CMS_ROLES.lovManage, ...CMS_ROLES.ppcPublish])];
CMS_ROLES.any = [
  ...new Set([...CMS_ROLES.items, ...CMS_ROLES.lovManage, ...CMS_ROLES.lovVerify, ...CMS_ROLES.lovApprove]),
];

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
