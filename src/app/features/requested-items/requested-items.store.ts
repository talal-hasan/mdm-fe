import { Injectable, computed, inject, signal, afterNextRender } from '@angular/core';
import { Inventory } from '../inventory/inventory';
import { Item, ItemFilters, ItemListQuery } from '../inventory/inventory.types';
import { ApiError, InventoryApproval, WorkflowActionBody } from './similarity';
import { SourceContext } from '../../core/auth/source-context';
import { EXPORT_PAGE_SIZE, fetchAllItems, matchesModified, ModifiedRange } from '../inventory/item-list-tools';

// Oracle: shows everything NOT yet finally approved — Draft, In review, and
// Rejected (so a rejected item can be corrected and resubmitted, same as
// the Master Data staging workflow). Only the final APPROVED state leaves
// this list.
// Both final stages leave this list — APPROVED (a reviewer's approval) and
// AUTOAPPROVED (approved by the similarity check on create). Only APPROVED
// used to be excluded, so auto-approved Oracle items showed up here.
const ORACLE_FINAL_STAGES = ['APPROVED', 'AUTOAPPROVED'];

// Datatex Apparel: same idea as Oracle — Draft/InProcess/Rejected all stay
// here; only the two "final" stages (manual approval and the auto-approve
// path) leave for Inventory.
const DATATEX_FINAL_STAGES = ['APPROVED', 'AUTOAPPROVED'];

@Injectable()
export class RequestedItemsStore {
  private readonly api = inject(Inventory);
  private readonly approvalApi = inject(InventoryApproval);
  private readonly sourceCtx = inject(SourceContext);
  readonly actionPending = signal<number | null>(null);

  private get stageOpts(): { excludeStages?: string[]; requireStages?: string[] } {
    return this.sourceCtx.active() === 'datatex-apparel'
      ? { excludeStages: DATATEX_FINAL_STAGES }
      : { excludeStages: ORACLE_FINAL_STAGES };
  }

  readonly query = signal<ItemListQuery>({
    filters: {},
    sort: { field: 'updatedAt', dir: 'desc' },
    pageNumber: 0,
    pageSize: 50,
  });
  readonly items = signal<Item[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly hasMore = signal(false);
  // False until the first load finishes, so the empty state ("No requests
  // yet / + New item") is never shown before the list has been fetched.
  readonly loaded = signal(false);

  constructor() {
    afterNextRender(() => {
      void this.reload();
    });
  }

  async reload(): Promise<void> {
    this.loading.set(true);
    const q = { ...this.query(), pageNumber: 0 };
    this.query.set(q);
    try {
      const res = await this.api.list(q, this.stageOpts);
      this.items.set(res.items);
      this.total.set(res.totalElements);
      this.hasMore.set(!res.last);
    } finally {
      // A failed request used to leave `loading` stuck on.
      this.loading.set(false);
      this.loaded.set(true);
    }
  }

  async loadMore(): Promise<void> {
    if (this.loading() || !this.hasMore()) return;
    this.loading.set(true);
    const nextPage = this.query().pageNumber + 1;
    const q = { ...this.query(), pageNumber: nextPage };
    this.query.set(q);
    try {
      const res = await this.api.list(q, this.stageOpts);
      this.items.update((c) => [...c, ...res.items]);
      this.hasMore.set(!res.last);
    } finally {
      this.loading.set(false);
    }
  }

  /** The loaded rows inside the Modified date range -- what the list shows. */
  readonly rows = computed(() => {
    const f = this.query().filters;
    return f.modifiedFrom || f.modifiedTo ? this.items().filter((it) => matchesModified(it, f)) : this.items();
  });

  /** Every item matching the current filters and sort, loaded or not. */
  async exportRows(onProgress?: (fetched: number) => void): Promise<Item[]> {
    const q = this.query();
    const opts = this.stageOpts;
    const source = this.sourceCtx.active();
    const items = await fetchAllItems((pageNumber) => {
      // The API client follows the current source; don't mix two systems.
      if (this.sourceCtx.active() !== source) throw new Error('Source changed during export.');
      return this.api.list({ ...q, pageNumber, pageSize: EXPORT_PAGE_SIZE }, opts);
    }, onProgress);
    return items.filter((it) => matchesModified(it, q.filters));
  }

  /** Browser-side only, so no reload: the range is applied to what is loaded. */
  setModifiedRange(range: ModifiedRange): void {
    this.query.update((q) => ({ ...q, filters: { ...q.filters, ...range } }));
  }

  patchFilters(patch: Partial<ItemFilters>): void {
    this.query.update((q) => ({ ...q, filters: { ...q.filters, ...patch } }));
    void this.reload();
  }

  setSort(field: ItemListQuery['sort']['field']): void {
    this.query.update((q) => ({
      ...q,
      sort: { field, dir: q.sort.field === field && q.sort.dir === 'asc' ? 'desc' : 'asc' },
    }));
    void this.reload();
  }

  // Submit moves Draft/Rejected → in review — the item stays in this list,
  // just under a different stage, so we refetch rather than remove it.
  async submit(oid: number, body: WorkflowActionBody): Promise<{ ok: boolean; error?: string }> {
    return this.runAction(oid, () => this.approvalApi.submit(oid, body), 'refresh');
  }

  // Approve is a final state (leaves this list); reject stays visible so it
  // can be corrected and resubmitted, so it also just refreshes.
  async approve(oid: number, body: WorkflowActionBody): Promise<{ ok: boolean; error?: string }> {
    return this.runAction(oid, () => this.approvalApi.approve(oid, body), 'remove');
  }

  async reject(oid: number, body: WorkflowActionBody): Promise<{ ok: boolean; error?: string }> {
    return this.runAction(oid, () => this.approvalApi.reject(oid, body), 'refresh');
  }

  private async runAction(
    oid: number,
    action: () => Promise<unknown>,
    onSuccess: 'remove' | 'refresh',
  ): Promise<{ ok: boolean; error?: string }> {
    this.actionPending.set(oid);
    try {
      await action();
      if (onSuccess === 'remove') {
        this.items.update((items) => items.filter((i) => i.oid !== oid));
        this.total.update((t) => Math.max(0, t - 1));
      } else {
        await this.reload();
      }
      return { ok: true };
    } catch (err) {
      const message = err instanceof ApiError ? err.detail?.detail || err.message : 'Something went wrong. Please try again.';
      return { ok: false, error: message };
    } finally {
      this.actionPending.set(null);
    }
  }
}
