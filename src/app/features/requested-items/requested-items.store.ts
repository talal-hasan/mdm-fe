import { Injectable, computed, inject, signal, afterNextRender } from '@angular/core';
import { Inventory } from '../inventory/inventory';
import { Item, ItemFilters, ItemListQuery } from '../inventory/inventory.types';
import { ApiError, InventoryApproval, WorkflowActionBody } from './similarity';
import { SourceContext } from '../../core/auth/source-context';
import { EXPORT_PAGE_SIZE, fetchAllItems, matchesModified, ModifiedRange } from '../inventory/item-list-tools';

// Everything not yet approved, for Oracle and Datatex alike. Drafts are in
// because a new Datatex item starts as one and is submitted from this list.
const REQUESTED_STAGES = ['DRAFT', 'INPROCESS', 'REJECT'];

@Injectable()
export class RequestedItemsStore {
  private readonly api = inject(Inventory);
  private readonly approvalApi = inject(InventoryApproval);
  private readonly sourceCtx = inject(SourceContext);
  readonly actionPending = signal<number | null>(null);

  readonly query = signal<ItemListQuery>({
    filters: { active: true },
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

  // Bumped on every reload, so a slower, older response can't overwrite a newer one.
  private loadId = 0;

  async reload(): Promise<void> {
    const id = ++this.loadId;
    this.loading.set(true);
    const q = { ...this.query(), pageNumber: 0 };
    this.query.set(q);
    try {
      const res = await this.api.list(q, { stages: REQUESTED_STAGES });
      if (id !== this.loadId) return;
      this.items.set(res.items);
      this.total.set(res.totalElements);
      this.hasMore.set(!res.last);
    } finally {
      // A failed request used to leave `loading` stuck on.
      if (id === this.loadId) {
        this.loading.set(false);
        this.loaded.set(true);
      }
    }
  }

  async loadMore(): Promise<void> {
    if (this.loading() || !this.hasMore()) return;
    const id = this.loadId;
    this.loading.set(true);
    const q = { ...this.query(), pageNumber: this.query().pageNumber + 1 };
    try {
      const res = await this.api.list(q, { stages: REQUESTED_STAGES });
      if (id !== this.loadId) return;
      // Only now: a failed page is asked for again on the next click.
      this.query.update((cur) => ({ ...cur, pageNumber: q.pageNumber }));
      this.items.update((c) => [...c, ...res.items]);
      this.total.set(res.totalElements);
      this.hasMore.set(!res.last);
    } finally {
      if (id === this.loadId) this.loading.set(false);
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
    const source = this.sourceCtx.active();
    const items = await fetchAllItems((pageNumber) => {
      // The API client follows the current source; don't mix two systems.
      if (this.sourceCtx.active() !== source) throw new Error('Source changed during export.');
      return this.api.list({ ...q, pageNumber, pageSize: EXPORT_PAGE_SIZE }, { stages: REQUESTED_STAGES });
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

  setPageSize(size: number): void {
    this.query.update((q) => ({ ...q, pageSize: size }));
    void this.reload();
  }

  // Submit moves Draft/Rejected → in review — the item stays in this list,
  // just under a different stage, so we refetch rather than remove it.
  async submit(oid: number, body: WorkflowActionBody): Promise<{ ok: boolean; error?: string }> {
    return this.runAction(oid, () => this.approvalApi.submit(oid, body));
  }

  // Approve is a final state, so the reload drops the item from this list;
  // reject stays visible so it can be corrected and resubmitted.
  async approve(oid: number, body: WorkflowActionBody): Promise<{ ok: boolean; error?: string }> {
    return this.runAction(oid, () => this.approvalApi.approve(oid, body));
  }

  async reject(oid: number, body: WorkflowActionBody): Promise<{ ok: boolean; error?: string }> {
    return this.runAction(oid, () => this.approvalApi.reject(oid, body));
  }

  private async runAction(
    oid: number,
    action: () => Promise<unknown>,
  ): Promise<{ ok: boolean; error?: string }> {
    this.actionPending.set(oid);
    try {
      await action();
      // Always re-read: removing a row locally would shift the server's pages
      // and make "Load more" skip an item.
      await this.reload();
      return { ok: true };
    } catch (err) {
      const message = err instanceof ApiError ? err.detail?.detail || err.message : 'Something went wrong. Please try again.';
      return { ok: false, error: message };
    } finally {
      this.actionPending.set(null);
    }
  }
}
