import { inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { AuthService } from './auth';
import { CMS_ROLES, Permission, YARN_ROLES } from './permission';

export interface AppSection {
  label: string;
  link: string;
  /** Any one of these roles opens the section. */
  roles: string[];
}

/**
 * The app's top-level screens and who may open each one: one list read by
 * the routes (authGuard), the menu (Shell) and the landing redirect, so the
 * three cannot disagree. Order matters -- it is the menu order, and a
 * user lands on the first section they can open.
 */
export const SECTIONS = {
  // The YARN_* roles sit beside the older item.* / request.* / masterdata.*
  // ones rather than replacing them, so users still on those keep their
  // screens while accounts move across.
  inventory: { label: 'Inventory', link: '/inventory', roles: ['item.view', ...YARN_ROLES.items, ...CMS_ROLES.items] },
  requested: {
    label: 'Requested items',
    link: '/requested',
    roles: ['request.view.own', 'request.view.all', ...YARN_ROLES.items, ...CMS_ROLES.items],
  },
  masterData: {
    label: 'Master data',
    link: '/master-data',
    roles: ['masterdata.manage', ...YARN_ROLES.any, ...CMS_ROLES.any],
  },
  approvals: {
    label: 'Approvals',
    link: '/approvals',
    roles: ['item.approve.L1', 'item.approve.L2', 'item.approve.steward', ...YARN_ROLES.approvers, ...CMS_ROLES.workflow],
  },
} satisfies Record<string, AppSection>;

export const SECTION_ORDER: AppSection[] = [
  SECTIONS.inventory,
  SECTIONS.requested,
  SECTIONS.masterData,
  SECTIONS.approvals,
];

/** The first section this user may open, or null if there is none. */
export function homeSection(perms: Permission): AppSection | null {
  return SECTION_ORDER.find((s) => perms.canAny(s.roles)) ?? null;
}

/** Route redirect for '': the user's own landing screen. A LOV requester
 *  lands on Master data rather than on an Inventory list they cannot load. */
export function homeRedirect(): string {
  // Before sign-in there are no roles to choose by. Any guarded section
  // will do: its guard sends the user to login, and login comes back to
  // '/', which then resolves properly.
  if (environment.authEnabled && !inject(AuthService).isAuthenticated()) return SECTION_ORDER[0].link;
  return homeSection(inject(Permission))?.link ?? '/forbidden';
}
