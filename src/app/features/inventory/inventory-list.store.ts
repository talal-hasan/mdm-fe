import { Injectable, computed, inject, signal, afterNextRender } from '@angular/core';
import { Inventory } from './inventory';
import { Item, ItemFilters, ItemListQuery } from './inventory.types';
import { SourceContext } from '../../core/auth/source-context';
import { EXPORT_PAGE_SIZE, fetchAllItems, matchesModified, ModifiedRange } from './item-list-tools';

// Oracle inventory shows items past the request stage only: drafts and
// rejected items live in Requested Items until they're approved. The
// stage comes back as both "REJECT" and "REJECTED" depending on the path.
const ORACLE_HIDDEN_STAGES = ['DRAFT', 'REJECT', 'REJECTED'];
const DATATEX_FINAL_STAGES = ['APPROVED', 'AUTOAPPROVED'];

@Injectable()
export class InventoryListStore {
  private readonly api = inject(Inventory);
  private readonly sourceCtx = inject(SourceContext);

  private get stageOpts(): { excludeStages?: string[]; requireStages?: string[] } {
    return this.sourceCtx.active() === 'datatex-apparel'
      ? { requireStages: DATATEX_FINAL_STAGES }
      : { excludeStages: ORACLE_HIDDEN_STAGES };
  }

  readonly query = signal<ItemListQuery>({
    // Active items only until the user picks otherwise.
    filters: { active: true },
    sort: { field: 'updatedAt', dir: 'desc' },
    pageNumber: 0,
    pageSize: 50,
  });
  readonly items = signal<Item[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly hasMore = signal(false);

  constructor() {
    afterNextRender(() => {
      void this.reload();
    });
  }

  async reload(): Promise<void> {
    this.loading.set(true);
    const q = { ...this.query(), pageNumber: 0 };
    this.query.set(q);
    const res = await this.api.list(q, this.stageOpts);
    this.items.set(res.items);
    this.total.set(res.totalElements);
    this.hasMore.set(!res.last);
    this.loading.set(false);
  }

  async loadMore(): Promise<void> {
    if (this.loading() || !this.hasMore()) return;
    this.loading.set(true);
    const nextPage = this.query().pageNumber + 1;
    const q = { ...this.query(), pageNumber: nextPage };
    this.query.set(q);
    const res = await this.api.list(q, this.stageOpts);
    this.items.update((c) => [...c, ...res.items]);
    this.hasMore.set(!res.last);
    this.loading.set(false);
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

  setPageSize(size: number): void {
    this.query.update((q) => ({ ...q, pageSize: size }));
    void this.reload();
  }
}
