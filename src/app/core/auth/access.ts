import { Injectable, computed, inject } from '@angular/core';
import { Permission, YARN_ROLES } from './permission';
import { SourceContext } from './source-context';

/**
 * Master-data entities that belong to YARN_SUSTAINABILITY_MANAGER rather
 * than to the requestors/approvers of a system: fibers, brands and
 * certificates (keys as in master-data.config.ts).
 */
export const SUSTAINABILITY_ENTITY_KEYS: ReadonlySet<string> = new Set(['fiber', 'certificate', 'brand']);

// The roles the screens checked before the YARN_* ones existed. Kept
// verbatim: anyone still holding them sees exactly what they saw before.
const LEGACY = {
  createItem: ['item.create.ECRU', 'item.create.DYED', 'item.create.TWISTING', 'item.create.COVERING'],
  submitItem: ['item.approve.L1', 'item.approve.manage', 'item.submit'],
  reviewItem: ['item.approve.L1', 'item.approve.manage'],
  createLov: ['masterdata.manage', 'masterdata.create'],
  submitLov: ['masterdata.manage', 'masterdata.submit'],
  reviewLov: ['masterdata.manage', 'masterdata.approve'],
};

/**
 * What the signed-in user may DO, per source: the answer behind every
 * Create / Edit / Submit / Approve / Reject control.
 *
 * These checks decide what the UI offers, nothing more -- the Core service
 * stays the final authority, and a refused call is reported by the HTTP
 * layer (auth-error.interceptor.ts). So when in doubt a control is shown
 * rather than hidden: a clear "no permission" message is a better failure
 * than a missing button for something the user is in fact allowed to do.
 *
 * Two schemes are honoured side by side. The YARN_* client roles are
 * per-system: Oracle and Datatex never leak into each other, and a
 * requestor cannot approve. The older item.* / masterdata.* roles are not
 * tied to a system and are checked exactly as they always were.
 *
 * `source` is an erpSource id ('oracle', 'datatex-apparel'). CMS has its own
 * role checks and never asks here; any other id answers false.
 */
@Injectable({ providedIn: 'root' })
export class Access {
  private readonly perms = inject(Permission);
  private readonly sourceCtx = inject(SourceContext);

  private owns(role: string): boolean {
    return this.perms.roles().includes(role);
  }

  private isRequestorFor(source: string): boolean {
    if (this.owns(YARN_ROLES.admin)) return true;
    if (source === 'oracle') return this.owns(YARN_ROLES.oracleRequestor);
    if (source === 'datatex-apparel') return this.owns(YARN_ROLES.datatexRequestor);
    return false;
  }

  private isApproverFor(source: string): boolean {
    if (this.owns(YARN_ROLES.admin)) return true;
    if (source === 'oracle') return this.owns(YARN_ROLES.oracleApprover);
    if (source === 'datatex-apparel') return this.owns(YARN_ROLES.datatexApprover);
    return false;
  }

  private isSustainability(): boolean {
    return this.owns(YARN_ROLES.admin) || this.owns(YARN_ROLES.sustainability);
  }

  /** True once the account carries any YARN_* item role -- i.e. it has been
   *  moved to the per-system scheme and the older, system-less rules no
   *  longer apply to it by default. */
  private onYarnRoles(): boolean {
    return YARN_ROLES.items.some((r) => this.owns(r));
  }

  // ── Items ────────────────────────────────────────────────────────────

  /** Create a new item, or edit a DRAFT/REJECTED one. */
  canCreateItemFor(source: string): boolean {
    return this.perms.canAny(LEGACY.createItem) || this.isRequestorFor(source);
  }

  /** Submit a draft for review. */
  canSubmitItemFor(source: string): boolean {
    return this.perms.canAny(LEGACY.submitItem) || this.isRequestorFor(source);
  }

  /** Approve or reject an item under review. */
  canReviewItemFor(source: string): boolean {
    return this.perms.canAny(LEGACY.reviewItem) || this.isApproverFor(source);
  }

  /**
   * Change an existing item from its detail panel (colours, sub-assemblies,
   * organizations, extra sources). Those controls were never tied to a role
   * before, so an account still on the older roles keeps them; an account on
   * the YARN_* roles needs to be a requestor for the system.
   */
  canModifyItemFor(source: string): boolean {
    return !this.onYarnRoles() || this.canCreateItemFor(source);
  }

  // ── LOVs (Master data) ───────────────────────────────────────────────
  // `entityKey` is the master-data entity (count, color, fiber...). Fibers,
  // brands and certificates answer to the sustainability role; everything
  // else to the system's requestors/approvers.

  canCreateLovFor(source: string, entityKey?: string): boolean {
    return this.perms.canAny(LEGACY.createLov) || this.lovRole(source, entityKey, 'requestor');
  }

  canSubmitLovFor(source: string, entityKey?: string): boolean {
    return this.perms.canAny(LEGACY.submitLov) || this.lovRole(source, entityKey, 'requestor');
  }

  canReviewLovFor(source: string, entityKey?: string): boolean {
    return this.perms.canAny(LEGACY.reviewLov) || this.lovRole(source, entityKey, 'approver');
  }

  private lovRole(source: string, entityKey: string | undefined, as: 'requestor' | 'approver'): boolean {
    if (entityKey && SUSTAINABILITY_ENTITY_KEYS.has(entityKey)) return this.isSustainability();
    return as === 'requestor' ? this.isRequestorFor(source) : this.isApproverFor(source);
  }

  // ── The same answers for the source the user is looking at now ───────

  readonly canCreateItem = computed(() => this.canCreateItemFor(this.sourceCtx.active()));
  readonly canSubmitItem = computed(() => this.canSubmitItemFor(this.sourceCtx.active()));
  readonly canReviewItem = computed(() => this.canReviewItemFor(this.sourceCtx.active()));
  readonly canModifyItem = computed(() => this.canModifyItemFor(this.sourceCtx.active()));
}
