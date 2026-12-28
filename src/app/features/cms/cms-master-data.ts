import { HttpErrorResponse } from '@angular/common/http';
import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, inject, resource, signal } from '@angular/core';
import { CmsLov, CmsLovAction, CmsLovEntityKey, CmsLovEntry, CmsLovQuery, CmsLovRequestStatus, CmsTargetSystem, cmsSyncStatusHint } from './cms-lov';
import { CMS_ROLES, Permission } from '../../core/auth/permission';
import { CmsBannedChemicalsList } from './cms-banned-chemicals-list';

interface TabDef {
  key: CmsLovEntityKey;
  label: string;
}

// 'group' is deliberately absent: chemical groups are MDM-internal
// classification, never pushed to ERP, and the wizard offers them from a
// fixed pair rather than this list. The entity itself stays in CmsLov --
// only the tab is gone.
const TABS: TabDef[] = [
  { key: 'itemType', label: 'Item Type / Functional Use' },
  { key: 'itemName', label: 'Item Name' },
  { key: 'area', label: 'Area of Use' },
  { key: 'brand', label: 'Manufacturer' },
];

const PAGE_SIZES = [20, 50, 100];

@Component({
  selector: 'app-cms-master-data',
  imports: [DecimalPipe, DatePipe, CmsBannedChemicalsList],
  // The history panel below reuses the Oracle/Datatex detail panel's own
  // .dp__history* classes rather than inventing a second copy of the same
  // timeline styling.
  styleUrls: ['../item-detail-panel/item-detail-panel.scss', './cms-master-data.scss'],
  template: `
    <div class="md">
      <!-- No title row: the tabs open the page, with the loading note
           beside them. -->
      <div class="md__bar">
        <nav class="md__tabs">
          @for (t of tabs; track t.key) {
            <button type="button" class="md__tab" [class.is-on]="!showBanned() && activeTab() === t.key" (click)="selectTab(t.key)">
              {{ t.label }}
            </button>
          }
          <!-- Not a LOV: the read-only banned-chemical reference list (the
               one the verify dialog searches), shown in the same layout. -->
          <button type="button" class="md__tab" [class.is-on]="showBanned()" (click)="showBanned.set(true)">Banned Chemicals</button>
        </nav>
        @if (!showBanned() && loading() && items().length === 0) { <span class="md__loading">Loading…</span> }
      </div>

      @if (showBanned()) {
        <app-cms-banned-chemicals-list />
      } @else {

      <!-- Search / filter, applied by the API. Hidden for entities whose
           endpoint takes no query parameters (chemical group). -->
      @if (supports().filter) {
        <div class="md__filters">
          <span class="search-clear">
            <input
              class="md__search"
              type="text"
              [placeholder]="'Filter ' + activeLabel().toLowerCase() + '…'"
              [value]="query().name ?? ''"
              (input)="patchQuery({ name: asInput($event) }, true)"
            />
            @if (query().name) {
              <button type="button" class="search-clear__btn" (click)="patchQuery({ name: undefined }, true)" aria-label="Clear">&#10005;</button>
            }
          </span>
          <select class="md__search" (change)="onActive(asSelect($event))">
            <option value="">Active &amp; inactive</option>
            <option value="true" [selected]="query().active === true">Active only</option>
            <option value="false" [selected]="query().active === false">Inactive only</option>
          </select>
          @if (supports().sync) {
            <select class="md__search" (change)="onSyncStatus(asSelect($event))">
              <option value="">Any Oracle status</option>
              @for (s of syncStatuses; track s) {
                <option [value]="s" [selected]="query().syncStatus === s" [title]="syncStatusHint(s)">{{ s }}</option>
              }
            </select>
            <select class="md__search" (change)="onRequestStatus(asSelect($event))">
              <option value="">Any approval status</option>
              @for (s of requestStatuses; track s) {
                <option [value]="s" [selected]="query().requestStatus === s">{{ approvalStatusLabel(s) }}</option>
              }
            </select>
          }
        </div>
      }

      @if (perms.canAny(cmsRoles.lovManage)) {
        <div class="md__toolbar">
          <!-- Not a <form>: Enter in either box used to submit it and file a
               new LOV request on the spot. Creating one is a deliberate act,
               so only the button does it. -->
          <div class="md__add">
            <!-- Uppercased as it is typed, like the core Master data drawer:
                 these values are stored uppercase either way, so showing it
                 now beats surprising the user with it after saving. -->
            <input
              class="md__search"
              type="text"
              [placeholder]="'New ' + activeLabel() + ' name'"
              [value]="newName()"
              (input)="onNewNameInput($any($event.target))"
              (keydown.enter)="$event.preventDefault()"
            />
            <input
              class="md__search"
              type="text"
              placeholder="Comment (optional)"
              [value]="newComment()"
              (input)="newComment.set(asInput($event))"
              (keydown.enter)="$event.preventDefault()"
            />
            <button type="button" class="btn btn--primary" [disabled]="!newName().trim() || creating()" (click)="onCreate()">
              {{ creating() ? 'Adding…' : '+ Add ' + activeLabel() }}
            </button>
          </div>
        </div>
      }

      @if (createError()) {
        <div class="md__banner md__banner--error">{{ createError() }}</div>
      }

      @if (loadError()) {
        <div class="md__banner md__banner--error">Failed to load: {{ loadError() }}</div>
      } @else {
        <!-- Columns are shared tracks sized to their widest value (header
             included); every row is a subgrid of them, so the header and
             the data cannot disagree on a column's width. -->
        <div class="md__table" [style.--md-ncols]="isSyncable() ? 7 : 2">
          <div class="md__row md__row--head">
            @if (supports().sort) {
              <span class="md__c md__c--name md__sortable" (click)="toggleSort()">Name{{ sortMark() }}</span>
            } @else {
              <span class="md__c md__c--name">Name</span>
            }
            <span class="md__c">Requested by</span>
            @if (isSyncable()) {
              <span class="md__c md__c--sync">Oracle</span>
              <span class="md__c md__c--sync">Datatex</span>
              <span class="md__c md__c--actions">Actions</span>
              <span class="md__c md__c--status">Approval</span>
              <span class="md__c md__c--actions">Approval actions</span>
            }
          </div>
          <div class="md__tableBody">
          @for (row of items(); track row.oid) {
            <div class="md__row">
              <span class="md__c md__c--name">{{ row.name }}</span>
              <span class="md__c md__c--muted">{{ row.requestorName || row.requestedBy || '—' }}</span>
              @if (isSyncable()) {
                <span class="md__c md__c--sync">
                  <span class="pill pill--hint" [class]="'pill--' + pillClass(row, 'ORACLE')" [title]="syncStatusHint(statusFor(row, 'ORACLE'))">{{ statusFor(row, 'ORACLE') ?? 'Not synced' }}</span>
                </span>
                <span class="md__c md__c--sync">
                  <span class="pill pill--hint" [class]="'pill--' + pillClass(row, 'DATATEX')" [title]="syncStatusHint(statusFor(row, 'DATATEX'))">{{ statusFor(row, 'DATATEX') ?? 'Not synced' }}</span>
                </span>
                <span class="md__c md__c--actions">
                  <!-- Only the LOV requester can push a value to ERP —
                       verifiers/approvers decide the request, they don't
                       also get to sync it. Whether each button shows is
                       the backend's canInterfaceTo* flag (see canSync); it
                       is not tied to the approval status, since values
                       that came from ERP have no approval request at all
                       (currentStatus null) and can still be pushable. -->
                  @if (perms.canAny(cmsRoles.lovSync)) {
                    @if (canSync(row, 'ORACLE')) {
                      <button type="button" class="btn btn--sm" [disabled]="isSyncing(row.oid, 'ORACLE')" (click)="sync(row, 'ORACLE')">
                        {{ isSyncing(row.oid, 'ORACLE') ? 'Syncing…' : 'Sync Oracle' }}
                      </button>
                    }
                    @if (canSync(row, 'DATATEX')) {
                      <button type="button" class="btn btn--sm" [disabled]="isSyncing(row.oid, 'DATATEX')" (click)="sync(row, 'DATATEX')">
                        {{ isSyncing(row.oid, 'DATATEX') ? 'Syncing…' : 'Sync Datatex' }}
                      </button>
                    }
                    @if (!canSync(row, 'ORACLE') && !canSync(row, 'DATATEX')) {
                      <span class="md__note">{{ noSyncNote(row) }}</span>
                    }
                  } @else if (row.currentStatus !== 'APPROVED') {
                    <span class="md__note">Sync available once approved</span>
                  }
                  @if (syncError(row.oid)) {
                    <span class="md__syncerr">{{ syncError(row.oid) }}</span>
                  }
                </span>
                <span class="md__c md__c--status">
                  <span class="pill" [class]="'pill--' + approvalPillClass(row)">{{ approvalLabel(row) }}</span>
                </span>
                <span class="md__c md__c--actions">
                  @if (canReject(row)) {
                    <input
                      class="md__search md__actionComment"
                      type="text"
                      placeholder="Comment (optional)"
                      [value]="commentFor(row.oid)"
                      (input)="setComment(row.oid, asInput($event))"
                    />
                  }
                  <!-- Verify is the verifier's alone. Reject at this stage is
                       open to the verifier and to the approver too (see
                       canReject): the same REJECT action, which ends the
                       request as Rejected. -->
                  @if (row.currentStatus === 'PENDING_VERIFICATION' && perms.canAny(cmsRoles.lovVerify)) {
                    <button type="button" class="btn btn--sm" [disabled]="isActing(row.oid)" (click)="performAction(row, 'VERIFY')">
                      {{ isActing(row.oid) ? 'Submitting…' : 'Verify' }}
                    </button>
                  }
                  @if (row.currentStatus === 'PENDING_VERIFICATION' && canReject(row)) {
                    <button type="button" class="btn btn--sm btn--danger" [disabled]="isActing(row.oid)" (click)="performAction(row, 'REJECT')">
                      Reject
                    </button>
                  }
                  @if (row.currentStatus === 'PENDING_APPROVAL' && perms.canAny(cmsRoles.lovApprove)) {
                    <button type="button" class="btn btn--sm" [disabled]="isActing(row.oid)" (click)="performAction(row, 'APPROVE')">
                      {{ isActing(row.oid) ? 'Submitting…' : 'Approve' }}
                    </button>
                    <button type="button" class="btn btn--sm btn--danger" [disabled]="isActing(row.oid)" (click)="performAction(row, 'REJECT')">
                      Reject
                    </button>
                  }
                  <button type="button" class="btn btn--sm" (click)="toggleHistory(row.oid)">
                    {{ historyOpenOid() === row.oid ? 'Hide history' : 'History' }}
                  </button>
                  @if (actionError(row.oid)) {
                    <span class="md__syncerr">{{ actionError(row.oid) }}</span>
                  }
                </span>
              }
            </div>
            @if (isSyncable() && historyOpenOid() === row.oid) {
              <div class="dp__body" style="padding: 8px 16px 16px;">
                @if (historyRes.isLoading()) {
                  <p class="dp__empty">Loading history…</p>
                } @else if (!(historyRes.value() ?? []).length) {
                  <p class="dp__empty">No history recorded yet.</p>
                } @else {
                  <ol class="dp__history">
                    @for (entry of historyRes.value()!; track entry.oid + '_' + (entry.performedAt ?? '')) {
                      <li class="dp__historyItem">
                        <div class="dp__historyHead">
                          <span class="dp__historyAction">{{ entry.status }}</span>
                          <span class="dp__historyWhen">{{ entry.performedAt | date: 'medium' }}</span>
                        </div>
                        <p class="dp__historyWho">{{ entry.performedByName || entry.performedBy || 'Unknown' }}</p>
                        @if (entry.comments) {
                          <p class="dp__historyComments">&quot;{{ entry.comments }}&quot;</p>
                        }
                      </li>
                    }
                  </ol>
                }
              </div>
            }
          } @empty {
            @if (!loading()) {
              <div class="md__empty">No {{ activeLabel().toLowerCase() }} entries yet.</div>
            }
          }
          </div>
        </div>

        <footer class="md__foot">
          <span class="md__count">{{ total() | number }} records · showing {{ items().length }}</span>
          <span class="md__footright">
            <label class="md__per">
              Per page
              <select (change)="setPageSize(+asSelect($event))">
                @for (n of pageSizes; track n) {
                  <option [value]="n" [selected]="n === pageSize()">{{ n }}</option>
                }
              </select>
            </label>
            @if (hasMore()) {
              <button type="button" class="btn" [disabled]="loading()" (click)="loadMore()">
                {{ loading() ? 'Loading…' : 'Load more' }}
              </button>
            } @else {
              <span class="md__end">End of results</span>
            }
          </span>
        </footer>
      }
      }
    </div>
  `,
})
export class CmsMasterData {
  private readonly cms = inject(CmsLov);
  protected perms = inject(Permission);
  protected cmsRoles = CMS_ROLES;

  protected tabs = TABS;
  protected pageSizes = PAGE_SIZES;
  protected activeTab = signal<CmsLovEntityKey>(TABS[0].key);
  /** The Banned Chemicals tab is open. Kept apart from activeTab, which
   *  stays the last LOV tab: everything keyed on it is a LOV call. */
  protected showBanned = signal(false);
  protected activeLabel = () => TABS.find((t) => t.key === this.activeTab())?.label ?? '';
  protected isSyncable = () => this.cms.isSyncable(this.activeTab());

  protected newName = signal('');
  protected newComment = signal('');
  protected creating = signal(false);
  protected createError = signal<string | null>(null);

  private syncingKeys = signal<Set<string>>(new Set());
  // `${oid}:${target}` pushes that succeeded this session -- see canSync.
  private syncedKeys = signal<ReadonlySet<string>>(new Set());
  private syncErrors = signal<Map<number, string>>(new Map());

  // ── LOV approval hierarchy (verify/approve/reject + history) ──────────
  private actingKeys = signal<Set<number>>(new Set());
  private actionErrors = signal<Map<number, string>>(new Map());
  private actionComments = signal<Map<number, string>>(new Map());
  protected historyOpenOid = signal<number | null>(null);
  protected historyRes = resource({
    params: () => (this.historyOpenOid() != null ? { key: this.activeTab(), oid: this.historyOpenOid()! } : null),
    loader: async ({ params }) => (params ? this.cms.history(params.key, params.oid) : []),
  });

  protected items = signal<CmsLovEntry[]>([]);
  protected total = signal(0);
  protected loading = signal(false);
  protected hasMore = signal(false);
  protected loadError = signal<string | null>(null);
  protected pageSize = signal(PAGE_SIZES[1]);

  protected readonly syncStatuses = ['PENDING', 'INTERFACED', 'SYNCED', 'FAILED'] as const;
  protected readonly requestStatuses: CmsLovRequestStatus[] = [
    'PENDING_VERIFICATION',
    'PENDING_APPROVAL',
    'APPROVED',
    'REJECTED',
  ];

  /** Server-side query for the active tab. Reset whenever the tab changes,
   *  since the filters are named per entity. */
  protected query = signal<CmsLovQuery>({});
  protected supports = () => this.cms.supports(this.activeTab());

  private queryTimer?: ReturnType<typeof setTimeout>;

  protected patchQuery(patch: Partial<CmsLovQuery>, debounce = false): void {
    this.query.update((q) => ({ ...q, ...patch }));
    clearTimeout(this.queryTimer);
    if (debounce) {
      this.queryTimer = setTimeout(() => void this.reload(), 300);
    } else {
      void this.reload();
    }
  }

  protected onActive(value: string): void {
    this.patchQuery({ active: value === '' ? undefined : value === 'true' });
  }

  protected onSyncStatus(value: string): void {
    this.patchQuery({ syncStatus: (value || undefined) as CmsLovQuery['syncStatus'] });
  }

  protected onRequestStatus(value: string): void {
    this.patchQuery({ requestStatus: (value || undefined) as CmsLovRequestStatus | undefined });
  }

  protected toggleSort(): void {
    this.patchQuery({ sortDirection: this.query().sortDirection === 'asc' ? 'desc' : 'asc' });
  }

  protected sortMark(): string {
    const dir = this.query().sortDirection;
    return dir ? (dir === 'asc' ? ' ↑' : ' ↓') : '';
  }
  private nextPage = 0;

  constructor() {
    void this.reload();
  }

  protected asInput = (e: Event) => (e.target as HTMLInputElement).value;
  protected asSelect = (e: Event) => (e.target as HTMLSelectElement).value;

  protected selectTab(key: CmsLovEntityKey): void {
    const wasBanned = this.showBanned();
    this.showBanned.set(false);
    if (this.activeTab() === key) {
      // Back from Banned Chemicals to the LOV tab it left: its list is
      // still loaded, but may have changed meanwhile.
      if (wasBanned) void this.reload();
      return;
    }
    this.activeTab.set(key);
    // Filters are entity-specific (the name param is the entity's own
    // field), so they do not carry across tabs.
    this.query.set({});
    this.newName.set('');
    this.newComment.set('');
    this.createError.set(null);
    this.historyOpenOid.set(null);
    // Oids are per entity, so one tab's finished pushes say nothing about
    // another tab's rows.
    this.syncedKeys.set(new Set());
    void this.reload();
  }

  protected setPageSize(size: number): void {
    this.pageSize.set(size);
    void this.reload();
  }

  protected async reload(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    this.nextPage = 0;
    this.items.set([]);
    try {
      const res = await this.cms.listPage(this.activeTab(), 0, this.pageSize(), this.query());
      this.items.set(res.items);
      this.total.set(res.totalElements);
      this.hasMore.set(!res.last);
      this.nextPage = 1;
    } catch (err) {
      this.loadError.set(this.describeError(err));
    } finally {
      this.loading.set(false);
    }
  }

  protected async loadMore(): Promise<void> {
    if (this.loading() || !this.hasMore()) return;
    this.loading.set(true);
    try {
      const res = await this.cms.listPage(this.activeTab(), this.nextPage, this.pageSize(), this.query());
      this.items.update((cur) => [...cur, ...res.items]);
      this.hasMore.set(!res.last);
      this.nextPage += 1;
    } catch (err) {
      this.loadError.set(this.describeError(err));
    } finally {
      this.loading.set(false);
    }
  }

  protected statusFor(row: CmsLovEntry, target: CmsTargetSystem): string | null {
    return row.externalMappings.find((m) => m.targetSystem === target)?.syncStatus ?? null;
  }

  /**
   * Whether this user may reject the row's request now. An approver can
   * reject at either open stage -- awaiting verification or awaiting their
   * own approval; a verifier only at the verification stage.
   */
  protected canReject(row: CmsLovEntry): boolean {
    if (row.currentStatus === 'PENDING_VERIFICATION') {
      return this.perms.canAny(CMS_ROLES.lovVerify) || this.perms.canAny(CMS_ROLES.lovApprove);
    }
    return row.currentStatus === 'PENDING_APPROVAL' && this.perms.canAny(CMS_ROLES.lovApprove);
  }

  /** Hover text for an ERP sync status pill or filter option. */
  protected syncStatusHint = cmsSyncStatusHint;

  /**
   * Whether the Sync button for one ERP shows. When the backend sends its
   * canInterfaceTo* flag, the flag alone decides: it already accounts for
   * approval and for what the ERP has, and it is the only signal that is
   * right for values imported from ERP, which carry no approval request
   * (currentStatus null) yet may still need pushing to the other ERP.
   *
   * A push that succeeded in this session hides the button straight away
   * too, so it cannot be pressed twice while the list reloads. Older
   * responses without the flag keep the previous rule: approved, and not
   * already synced there.
   */
  protected canSync(row: CmsLovEntry, target: CmsTargetSystem): boolean {
    if (this.syncedKeys().has(`${row.oid}:${target}`)) return false;
    const flag = target === 'ORACLE' ? row.canInterfaceToOracle : row.canInterfaceToDatatex;
    if (flag != null) return flag;
    return row.currentStatus === 'APPROVED' && this.statusFor(row, target) !== 'SYNCED';
  }

  /** Why a row offers no Sync button at all. */
  protected noSyncNote(row: CmsLovEntry): string {
    if (row.currentStatus === 'REJECTED') return 'Rejected — nothing to sync';
    if (row.currentStatus === 'PENDING_VERIFICATION' || row.currentStatus === 'PENDING_APPROVAL') {
      return 'Sync available once approved';
    }
    return 'Sent to Oracle & Datatex';
  }

  protected pillClass(row: CmsLovEntry, target: CmsTargetSystem): 'ok' | 'warn' | 'muted' {
    const status = this.statusFor(row, target);
    if (status === 'SYNCED') return 'ok';
    if (status === 'FAILED') return 'warn';
    return 'muted';
  }

  protected isSyncing(oid: number, target: CmsTargetSystem): boolean {
    return this.syncingKeys().has(`${oid}:${target}`);
  }

  protected syncError(oid: number): string | undefined {
    return this.syncErrors().get(oid);
  }

  private static readonly APPROVAL_LABELS: Record<CmsLovRequestStatus, string> = {
    PENDING_VERIFICATION: 'Pending verification',
    PENDING_APPROVAL: 'Pending approval',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
  };

  protected approvalLabel(row: CmsLovEntry): string {
    return row.currentStatus ? CmsMasterData.APPROVAL_LABELS[row.currentStatus] : '—';
  }

  protected approvalStatusLabel(status: CmsLovRequestStatus): string {
    return CmsMasterData.APPROVAL_LABELS[status];
  }

  protected commentFor(oid: number): string {
    return this.actionComments().get(oid) ?? '';
  }

  protected setComment(oid: number, v: string): void {
    this.actionComments.update((m) => new Map(m).set(oid, v));
  }

  protected approvalPillClass(row: CmsLovEntry): 'ok' | 'warn' | 'muted' {
    if (row.currentStatus === 'APPROVED') return 'ok';
    if (row.currentStatus === 'REJECTED') return 'warn';
    return 'muted';
  }

  protected isActing(oid: number): boolean {
    return this.actingKeys().has(oid);
  }

  protected actionError(oid: number): string | undefined {
    return this.actionErrors().get(oid);
  }

  protected toggleHistory(oid: number): void {
    this.historyOpenOid.update((cur) => (cur === oid ? null : oid));
  }

  protected async performAction(row: CmsLovEntry, action: CmsLovAction): Promise<void> {
    if (this.isActing(row.oid)) return;
    this.actingKeys.update((s) => new Set(s).add(row.oid));
    this.actionErrors.update((m) => {
      const next = new Map(m);
      next.delete(row.oid);
      return next;
    });
    try {
      await this.cms.performAction(this.activeTab(), row.oid, action, this.commentFor(row.oid) || undefined);
      this.actionComments.update((m) => {
        const next = new Map(m);
        next.delete(row.oid);
        return next;
      });
      void this.reload();
      if (this.historyOpenOid() === row.oid) this.historyRes.reload();
    } catch (err) {
      this.actionErrors.update((m) => new Map(m).set(row.oid, this.describeError(err)));
    } finally {
      this.actingKeys.update((s) => {
        const next = new Set(s);
        next.delete(row.oid);
        return next;
      });
    }
  }

  // Pulls the server's actual error text out of an HttpErrorResponse when
  // present — err.message alone is just a generic "Http failure response
  // for URL: 500 ..." string, not the reason.
  private describeError(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      const body = err.error;
      if (body && typeof body === 'object') {
        const detail = (body as Record<string, unknown>)['error'];
        if (typeof detail === 'string') return detail;
        if (detail && typeof detail === 'object') {
          const d = (detail as Record<string, unknown>)['detail'];
          if (typeof d === 'string') return d;
        }
        const message = (body as Record<string, unknown>)['message'];
        if (typeof message === 'string') return message;
      }
      return `${err.status} ${err.statusText}`;
    }
    return err instanceof Error ? err.message : 'Failed';
  }

  /** Uppercases the new-value field in place, keeping the caret where it
   *  was — see MasterData.setDraftText for the same handling. */
  protected onNewNameInput(el: HTMLInputElement): void {
    const upper = el.value.toUpperCase();
    if (el.value !== upper) {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const sameLength = upper.length === el.value.length;
      el.value = upper;
      if (sameLength && start !== null && end !== null) el.setSelectionRange(start, end);
    }
    this.newName.set(upper);
  }

  protected async onCreate(): Promise<void> {
    // Uppercased on input already; repeated here so a paste that never
    // fired an input event, or a future caller, cannot slip past it.
    const name = this.newName().trim().toUpperCase();
    if (!name || this.creating()) return;
    this.creating.set(true);
    this.createError.set(null);
    try {
      await this.cms.create(this.activeTab(), name, this.newComment().trim() || undefined);
      this.newName.set('');
      this.newComment.set('');
      void this.reload();
    } catch (err) {
      this.createError.set(this.describeError(err));
    } finally {
      this.creating.set(false);
    }
  }

  protected async sync(row: CmsLovEntry, target: CmsTargetSystem): Promise<void> {
    const key = `${row.oid}:${target}`;
    this.syncingKeys.update((s) => new Set(s).add(key));
    this.syncErrors.update((m) => {
      const next = new Map(m);
      next.delete(row.oid);
      return next;
    });
    try {
      await this.cms.syncTo(this.activeTab(), row.oid, target);
      this.syncedKeys.update((s) => new Set(s).add(key));
      void this.reload();
    } catch (err) {
      this.syncErrors.update((m) => new Map(m).set(row.oid, this.describeError(err)));
    } finally {
      this.syncingKeys.update((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
    }
  }
}
