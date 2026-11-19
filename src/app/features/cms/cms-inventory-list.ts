import { Component, DestroyRef, ElementRef, effect, inject, input, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { cmsErrorMessage } from './cms-error';
import { CmsInventory, CmsInventoryClientFilter, CmsInventoryItem, CmsInventoryQuery, isOrgSettled, localDay } from './cms-inventory';
import { CmsTargetSystem, cmsSyncStatusHint } from './cms-lov';
import { CmsInventoryListStore } from './cms-inventory-list.store';
import { CmsItemDetailPanel } from './cms-item-detail-panel';
import { CmsVerifyDialog, CmsVerifyDialogMode } from './cms-verify-dialog';
import { CmsZdhcLevel, CmsWorkflowStatus } from './cms-item-workflow';
import { CMS_ROLES, Permission } from '../../core/auth/permission';

const PAGE_SIZES = [25, 50, 100];

@Component({
  selector: 'app-cms-inventory-list',
  imports: [CmsItemDetailPanel, CmsVerifyDialog],
  providers: [CmsInventoryListStore],
  template: `
    <div class="inv" [class.inv--req]="mode() === 'requested'">
      @if (notice(); as n) {
        <div class="inv__notice" [class.inv__notice--bad]="n.kind === 'bad'">
          <span>{{ n.text }}</span>
          <button type="button" class="inv__noticeClose" (click)="notice.set(null)" aria-label="Dismiss">&#10005;</button>
        </div>
      }

      <!-- Search / filter — every field below is applied by the API, not
           in the browser, so results are correct across all pages. The
           page has no title row; the filters are the first thing on it,
           with New Item at the end of the same row. -->
      <div class="inv__filters">
        <span class="search-clear">
          <input
            class="inv__search"
            placeholder="Item code"
            [value]="store.query().itemCode ?? ''"
            (input)="store.patchQuery({ itemCode: asInput($event) }, true)"
          />
          @if (store.query().itemCode) {
            <button type="button" class="search-clear__btn" (click)="store.patchQuery({ itemCode: undefined }, true)" aria-label="Clear">&#10005;</button>
          }
        </span>
        <span class="search-clear">
          <input
            class="inv__search inv__search--wide"
            placeholder="Search description…"
            [value]="store.query().description ?? ''"
            (input)="store.patchQuery({ description: asInput($event) }, true)"
          />
          @if (store.query().description) {
            <button type="button" class="search-clear__btn" (click)="store.patchQuery({ description: undefined }, true)" aria-label="Clear">&#10005;</button>
          }
        </span>
        <span class="search-clear">
          <input
            class="inv__search"
            placeholder="Supplier"
            [value]="store.query().supplierName ?? ''"
            (input)="store.patchQuery({ supplierName: asInput($event) }, true)"
          />
          @if (store.query().supplierName) {
            <button type="button" class="search-clear__btn" (click)="store.patchQuery({ supplierName: undefined }, true)" aria-label="Clear">&#10005;</button>
          }
        </span>
        <span class="search-clear">
          <input
            class="inv__search"
            placeholder="Functional use"
            [value]="store.query().itemType ?? ''"
            (input)="store.patchQuery({ itemType: asInput($event) }, true)"
          />
          @if (store.query().itemType) {
            <button type="button" class="search-clear__btn" (click)="store.patchQuery({ itemType: undefined }, true)" aria-label="Clear">&#10005;</button>
          }
        </span>
        <span class="search-clear">
          <input
            class="inv__search"
            placeholder="Manufacturer"
            [value]="store.query().make ?? ''"
            (input)="store.patchQuery({ make: asInput($event) }, true)"
          />
          @if (store.query().make) {
            <button type="button" class="search-clear__btn" (click)="store.patchQuery({ make: undefined }, true)" aria-label="Clear">&#10005;</button>
          }
        </span>
        <select class="inv__search" (change)="onStatus(asSelect($event))">
          <option value="">All statuses</option>
          @for (s of statuses; track s) {
            <option [value]="s" [selected]="(store.query().status ?? [])[0] === s">{{ statusLabel(s) }}</option>
          }
        </select>
        <select class="inv__search" (change)="onActive(asSelect($event))">
          <option value="">Active &amp; inactive</option>
          <option value="true" [selected]="store.query().active === true">Active only</option>
          <option value="false" [selected]="store.query().active === false">Inactive only</option>
        </select>
        <!-- Is Sync column: both halves are API parameters. -->
        <select class="inv__search" aria-label="Sync target" (change)="onTargetSystem(asSelect($event))">
          <option value="">Any ERP</option>
          <option value="ORACLE" [selected]="store.query().targetSystem === 'ORACLE'">Oracle</option>
          <option value="DATATEX" [selected]="store.query().targetSystem === 'DATATEX'">Datatex</option>
        </select>
        <select class="inv__search" aria-label="Sync status" (change)="onSyncStatus(asSelect($event))">
          <option value="">Any sync status</option>
          @for (s of syncStatuses; track s) {
            <option [value]="s" [selected]="store.query().syncStatus === s" [title]="syncStatusHint(s)">{{ s }}</option>
          }
        </select>
        <!-- ZDHC level and the two date columns have no API parameter;
             they are matched in the browser (see CmsInventoryListStore). -->
        <select class="inv__search" aria-label="ZDHC level" (change)="onZdhc(asSelect($event))">
          <option value="">Any ZDHC level</option>
          @for (z of zdhcLevels; track z) {
            <option [value]="z" [selected]="store.clientFilter().zdhcLevel === z">{{ zdhcLabel(z) }}</option>
          }
          <option value="NONE" [selected]="store.clientFilter().zdhcLevel === 'NONE'">Not set</option>
        </select>
        <label class="inv__date" title="Date modified">
          <span class="inv__dateLabel">Modified</span>
          <input
            class="inv__search"
            type="date"
            aria-label="Date modified"
            [value]="store.clientFilter().modifiedOn ?? ''"
            (change)="store.patchClientFilter({ modifiedOn: asInput($event) || undefined })"
          />
        </label>
        <label class="inv__date" title="Status updated on">
          <span class="inv__dateLabel">Status updated</span>
          <input
            class="inv__search"
            type="date"
            aria-label="Status updated on"
            [value]="store.clientFilter().statusUpdatedOn ?? ''"
            (change)="store.patchClientFilter({ statusUpdatedOn: asInput($event) || undefined })"
          />
        </label>
        @if (hasFilters()) {
          <button type="button" class="btn inv__clear" (click)="clearFilters()">Clear filters</button>
        }
        <!-- Downloads every item matching the current filters and sort as
             CSV, not just the rows loaded on screen. -->
        <button
          type="button"
          class="btn inv__clear"
          [disabled]="exporting()"
          title="Download every item matching the current filters as CSV"
          (click)="exportCsv()"
        >
          {{ exporting() ? 'Exporting…' : 'Export CSV' }}
        </button>
        @if (mode() === 'inventory' && perms.canAny(cmsRoles.create)) {
          <button type="button" class="btn btn--primary inv__new" (click)="newItem()">+ New Item</button>
        }
      </div>

      <div class="inv__body" [style.--inv-code-box.px]="codeBoxWidth()">
      <!-- The header is a row inside the scrolling body, not a sibling of
           it, so it cannot drift away from the columns it labels. -->
      <div class="inv__head">
        <span #codeHead class="cell cell--code inv__sortable" (click)="store.toggleSort('itemCode')">Item Code{{ sortMark('itemCode') }}</span>
        <span class="cell cell--desc inv__sortable" (click)="store.toggleSort('description')">Description{{ sortMark('description') }}</span>
        <span class="cell cell--mod inv__sortable" (click)="store.toggleSort('dateModified')">Date Modified{{ sortMark('dateModified') }}</span>
        <span class="cell cell--group">Supplier</span>
        <span class="cell cell--group">Functional Use</span>
        <span class="cell cell--group">Manufacturer</span>
        <span class="cell cell--sync">Is Sync</span>
        <span class="cell cell--zdhc">ZDHC Level</span>
        <span class="cell cell--status">Status</span>
        <span class="cell cell--statusAt">Status Updated</span>
        @if (mode() === 'requested') {
          <span class="cell cell--actions">Actions</span>
        }
      </div>

        @if (store.loading() && store.items().length === 0) {
          <p class="inv__hint">Loading…</p>
        }
        @for (row of store.items(); track row.oid) {
          <div class="inv__row" (click)="openDetail(row.oid)">
            <span class="cell cell--code">{{ row.itemCode }}</span>
            <span class="cell cell--desc">{{ row.description }}</span>
            <span class="cell cell--mod">{{ day(row.updatedAt) }}</span>
            <span class="cell cell--group">{{ row.supplierName || '—' }}</span>
            <span class="cell cell--group">{{ row.attributes['itemType'] || '—' }}</span>
            <span class="cell cell--group">{{ row.attributes['make'] || '—' }}</span>
            <span class="cell cell--sync">
              <span class="pill pill--hint" [class]="'pill--' + syncPillClass(row)" [title]="syncLegend(row)">{{ syncSummary(row) }}</span>
            </span>
            <span class="cell cell--zdhc">{{ zdhcLabel(row.zdhcLevel) }}</span>
            <span class="cell cell--status">
              <span class="pill" [class]="'pill--' + statusPillClass(row)">{{ statusLabel(row.currentStatus) }}</span>
            </span>
            <span class="cell cell--statusAt">{{ statusUpdated(row) }}</span>
            @if (mode() === 'requested') {
              <span class="cell cell--actions">
                @switch (row.currentStatus) {
                  @case ('PENDING_APPROVAL') {
                    @if (perms.canAny(cmsRoles.approve)) {
                      <button type="button" class="act act--primary" title="Approve or reject this item" (click)="openDecide(row, $event)">Decide</button>
                    } @else {
                      <span class="act__note">Awaiting approval</span>
                    }
                  }
                  @case ('APPROVED') {
                    <!-- An ERP the item has already reached becomes a small
                         done tag instead of a disabled full-size button. -->
                    @if (erpSettled(row, 'ORACLE')) {
                      <span class="act__done" title="Already sent to Oracle">&#10003; Oracle</span>
                    } @else {
                      <button type="button" class="act" title="Sync to Oracle" [disabled]="syncing().has(row.oid)" (click)="syncOracle(row.oid, $event)">
                        &#8635; Oracle
                      </button>
                    }
                    @if (erpSettled(row, 'DATATEX')) {
                      <span class="act__done" title="Already sent to Datatex">&#10003; Datatex</span>
                    } @else {
                      <button type="button" class="act" title="Sync to Datatex" [disabled]="syncing().has(row.oid)" (click)="syncDatatex(row.oid, $event)">
                        &#8635; Datatex
                      </button>
                    }
                  }
                  @case ('REJECTED') {
                    <span class="act__rejected">Rejected</span>
                  }
                  @default {
                    @if (perms.canAny(cmsRoles.verify)) {
                      <button type="button" class="act act--primary" (click)="openVerify(row, $event)">Verify</button>
                    } @else {
                      <span class="act__note">Awaiting verification</span>
                    }
                  }
                }
              </span>
            }
          </div>
        } @empty {
          @if (!store.loading()) {
            <p class="inv__hint">No items.</p>
          }
        }
      </div>

      <footer class="inv__foot">
        <span class="inv__count">showing {{ store.items().length }}</span>
        <span class="inv__footright">
          <label class="inv__per">
            Per page
            <select (change)="store.setPageSize(+asSelect($event))">
              @for (n of pageSizes; track n) {
                <option [value]="n" [selected]="n === store.pageSize()">{{ n }}</option>
              }
            </select>
          </label>
          @if (store.hasMore()) {
            <button type="button" class="btn" [disabled]="store.loading()" (click)="store.loadMore()">
              {{ store.loading() ? 'Loading…' : 'Load more' }}
            </button>
          } @else {
            <span class="inv__end">End of results</span>
          }
        </span>
      </footer>
    </div>

    @if (selectedOid()) {
      <app-cms-item-detail-panel [oid]="selectedOid()!" (close)="selectedOid.set(null)" (changed)="store.reload()" />
    }

    @if (verifyTarget(); as t) {
      <app-cms-verify-dialog
        [oid]="t.oid"
        [itemCode]="t.itemCode"
        [currentZdhcLevel]="t.zdhcLevel"
        [mode]="t.dialogMode"
        (close)="verifyTarget.set(null)"
        (done)="store.reload()"
      />
    }
  `,
  styleUrl: './cms-inventory-list.scss',
})
export class CmsInventoryList {
  private readonly cms = inject(CmsInventory);
  private readonly router = inject(Router);
  protected store = inject(CmsInventoryListStore);
  protected perms = inject(Permission);
  protected cmsRoles = CMS_ROLES;

  // 'inventory' (default): SYNCED items. 'requested': everything else,
  // with per-row sync actions.
  mode = input<'inventory' | 'requested'>('inventory');

  // A signal, not a plain Set: the template's [disabled] binding reads it,
  // and a mutated Set notifies nothing.
  protected syncing = signal<ReadonlySet<number>>(new Set<number>());
  protected notice = signal<{ text: string; kind: 'ok' | 'bad' } | null>(null);
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  protected pageSizes = PAGE_SIZES;
  protected selectedOid = signal<number | null>(null);
  protected verifyTarget = signal<{
    oid: number;
    itemCode: string;
    zdhcLevel: CmsZdhcLevel | null;
    dialogMode: CmsVerifyDialogMode;
  } | null>(null);

  protected openVerify(row: CmsInventoryItem, e: Event): void {
    e.stopPropagation();
    this.verifyTarget.set({ oid: row.oid, itemCode: row.itemCode, zdhcLevel: row.zdhcLevel, dialogMode: 'verify' });
  }

  protected openDecide(row: CmsInventoryItem, e: Event): void {
    e.stopPropagation();
    this.verifyTarget.set({ oid: row.oid, itemCode: row.itemCode, zdhcLevel: row.zdhcLevel, dialogMode: 'decide' });
  }

  // The Requested view pins Item Code and Description side by side; the
  // description's sticky offset is the code cell's rendered width, which
  // depends on the longest code loaded -- so it is measured, not guessed.
  private codeHead = viewChild<ElementRef<HTMLElement>>('codeHead');
  protected codeBoxWidth = signal(0);

  constructor() {
    effect(() => this.store.setMode(this.mode()));

    const observer = new ResizeObserver(([entry]) =>
      this.codeBoxWidth.set(Math.ceil((entry.target as HTMLElement).getBoundingClientRect().width)),
    );
    effect(() => {
      const el = this.codeHead()?.nativeElement;
      observer.disconnect();
      if (el) observer.observe(el);
    });
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }

  protected readonly syncStatuses: NonNullable<CmsInventoryQuery['syncStatus']>[] = ['PENDING', 'INTERFACED', 'SYNCED', 'FAILED'];
  protected readonly zdhcLevels: CmsZdhcLevel[] = ['REGISTERED', 'UN_REGISTERED', 'LEVEL_ONE', 'LEVEL_TWO', 'LEVEL_THREE'];
  protected day = localDay;

  protected onTargetSystem(value: string): void {
    this.store.patchQuery({ targetSystem: (value || undefined) as CmsInventoryQuery['targetSystem'] });
  }

  protected onSyncStatus(value: string): void {
    this.store.patchQuery({ syncStatus: (value || undefined) as CmsInventoryQuery['syncStatus'] });
  }

  protected onZdhc(value: string): void {
    this.store.patchClientFilter({ zdhcLevel: (value || undefined) as CmsInventoryClientFilter['zdhcLevel'] });
  }

  /** Any filter set, server-side or browser-side (sorting is not a filter). */
  protected hasFilters(): boolean {
    const { sortBy: _s, sortDirection: _d, ...q } = this.store.query();
    const set = (v: unknown) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length);
    return Object.values(q).some(set) || Object.values(this.store.clientFilter()).some(set);
  }

  protected exporting = signal(false);

  /**
   * Downloads the list as CSV via the export endpoint, with the same
   * server-side filters and sort as the list itself.
   *
   * Two things the endpoint cannot express are handled here: the
   * Inventory view shows only SYNCED items, so that view asks for
   * syncStatus=SYNCED unless the user picked a sync status; and the ZDHC
   * level and date filters (browser-side only) are not in the file, which
   * the notice says when one of them is on.
   */
  protected async exportCsv(): Promise<void> {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.notice.set(null);
    const query: CmsInventoryQuery = { ...this.store.query() };
    if (this.mode() === 'inventory' && !query.syncStatus) query.syncStatus = 'SYNCED';
    try {
      const { blob, fileName } = await this.cms.exportCsv(query);
      const stamp = localDay(new Date().toISOString());
      const name = fileName || `cms-${this.mode() === 'requested' ? 'requested-items' : 'inventory'}-${stamp}.csv`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      const f = this.store.clientFilter();
      const skipped = [f.zdhcLevel && 'ZDHC level', f.modifiedOn && 'date modified', f.statusUpdatedOn && 'status updated'].filter(
        Boolean,
      );
      this.showNotice(
        skipped.length
          ? `Exported ${name}. The export cannot filter by ${skipped.join(', ')}, so those filters are not applied in the file.`
          : `Exported ${name}.`,
        skipped.length ? 'bad' : 'ok',
      );
    } catch (err) {
      this.showNotice(`Export failed — ${cmsErrorMessage(err)}`, 'bad');
    } finally {
      this.exporting.set(false);
    }
  }

  protected clearFilters(): void {
    const { sortBy, sortDirection } = this.store.query();
    this.store.clientFilter.set({});
    this.store.query.set({ sortBy, sortDirection });
    void this.store.reload();
  }

  protected asSelect = (e: Event): string => (e.target as HTMLSelectElement).value;
  protected asInput = (e: Event): string => (e.target as HTMLInputElement).value;

  protected readonly statuses: CmsWorkflowStatus[] = [
    'PENDING_VERIFICATION',
    'PENDING_APPROVAL',
    'APPROVED',
    'REJECTED',
  ];

  /** `status` is a repeatable param server-side; the UI offers one at a
   *  time, so an empty choice clears the list rather than sending ''. */
  protected onStatus(value: string): void {
    this.store.patchQuery({ status: value ? [value as CmsWorkflowStatus] : undefined });
  }

  protected onActive(value: string): void {
    this.store.patchQuery({ active: value === '' ? undefined : value === 'true' });
  }

  protected sortMark(field: string): string {
    const q = this.store.query();
    if (q.sortBy !== field) return '';
    return q.sortDirection === 'asc' ? ' ↑' : ' ↓';
  }

  protected openDetail(oid: number): void {
    this.selectedOid.set(oid);
  }

  protected newItem(): void {
    this.router.navigate(['/inventory/new']);
  }

  protected syncSummary(row: CmsInventoryItem): string {
    if (row.externalMappings.length === 0) return 'Not synced';
    return row.externalMappings.map((m) => `${m.targetSystem}: ${m.syncStatus}`).join(', ');
  }

  /** Hover legend for the Is Sync pill: what each ERP's status means, one
   *  line per ERP, in the same words as Master data's sync pills. */
  protected syncLegend(row: CmsInventoryItem): string {
    if (row.externalMappings.length === 0) return cmsSyncStatusHint(null);
    return row.externalMappings.map((m) => `${m.targetSystem}: ${m.syncStatus} — ${cmsSyncStatusHint(m.syncStatus)}`).join('\n');
  }

  protected syncStatusHint = cmsSyncStatusHint;

  protected syncPillClass(row: CmsInventoryItem): 'ok' | 'warn' | 'muted' {
    if (row.externalMappings.some((m) => m.syncStatus === 'SYNCED')) return 'ok';
    if (row.externalMappings.some((m) => m.syncStatus === 'FAILED')) return 'warn';
    return 'muted';
  }

  private static readonly STATUS_LABELS: Record<CmsWorkflowStatus, string> = {
    PENDING_VERIFICATION: 'Pending verification',
    PENDING_APPROVAL: 'Pending approval',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
  };

  private static readonly ZDHC_LABELS: Record<CmsZdhcLevel, string> = {
    REGISTERED: 'Registered',
    UN_REGISTERED: 'Un-registered',
    LEVEL_ONE: 'Level 1',
    LEVEL_TWO: 'Level 2',
    LEVEL_THREE: 'Level 3',
  };

  protected statusLabel(status: CmsWorkflowStatus | null): string {
    return status ? CmsInventoryList.STATUS_LABELS[status] : '—';
  }

  protected zdhcLabel(level: CmsZdhcLevel | null): string {
    return level ? CmsInventoryList.ZDHC_LABELS[level] : '—';
  }

  /**
   * When the item last changed workflow status, from currentStatusCreatedAt.
   * Older backends do not send that field yet, so its absence reads "NA"
   * rather than breaking the row; it fills in once the API provides it.
   */
  protected statusUpdated(row: CmsInventoryItem): string {
    const raw = row.currentStatusCreatedAt;
    if (!raw) return 'NA';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    const p = (n: number) => String(n).padStart(2, '0');
    return `${localDay(raw)} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  protected statusPillClass(row: CmsInventoryItem): 'ok' | 'warn' | 'muted' {
    if (row.currentStatus === 'APPROVED') return 'ok';
    if (row.currentStatus === 'REJECTED') return 'warn';
    return 'muted';
  }

  /**
   * Whether one ERP already has this item, and so the button for it should
   * be off. INTERFACED counts alongside SYNCED: the item has been handed
   * over and is queued on the far side, so pressing again only earns a 409.
   */
  protected erpSettled(row: CmsInventoryItem, target: CmsTargetSystem): boolean {
    return row.externalMappings.some((m) => m.targetSystem === target && isOrgSettled(m.syncStatus));
  }

  protected syncOracle(oid: number, e: Event): Promise<void> {
    return this.runSync(oid, e, 'Oracle', () => this.cms.syncToOracle(oid));
  }

  protected syncDatatex(oid: number, e: Event): Promise<void> {
    return this.runSync(oid, e, 'Datatex', () => this.cms.syncToDatatex(oid));
  }

  /**
   * Runs one ERP sync, and — the part that was missing — reports what
   * happened either way.
   *
   * Previously a rejected call (a 409 saying the item is already interfaced,
   * most often) escaped as an unhandled rejection: no message reached the
   * user, and the list reloaded as though the sync had worked. The button
   * also stayed stuck, because the in-flight set was a plain Set that
   * nothing was watching, so removing the oid never repainted it.
   */
  private async runSync(oid: number, e: Event, target: string, call: () => Promise<void>): Promise<void> {
    e.stopPropagation();
    if (this.syncing().has(oid)) return;

    this.setSyncing(oid, true);
    this.notice.set(null);
    try {
      await call();
      this.showNotice(`Item sent to ${target}.`, 'ok');
      await this.store.reload();
    } catch (err) {
      this.showNotice(`${target} sync failed — ${syncErrorMessage(err)}`, 'bad');
    } finally {
      this.setSyncing(oid, false);
    }
  }

  private setSyncing(oid: number, on: boolean): void {
    this.syncing.update((cur) => {
      const next = new Set(cur);
      on ? next.add(oid) : next.delete(oid);
      return next;
    });
  }

  protected showNotice(text: string, kind: 'ok' | 'bad'): void {
    clearTimeout(this.noticeTimer);
    this.notice.set({ text, kind });
    // A failure is the one worth reading twice, so it stays put until
    // dismissed or superseded; a success clears itself.
    if (kind === 'ok') this.noticeTimer = setTimeout(() => this.notice.set(null), 4000);
  }
}

/** A sync failure, worded for the banner. 409 (already interfaced) is the
 *  common one and gets a plain-English fallback of its own. */
function syncErrorMessage(err: unknown): string {
  return cmsErrorMessage(err, (status) =>
    status === 409 ? 'this item has already been sent, or is not in a state that allows syncing.' : null,
  );
}
