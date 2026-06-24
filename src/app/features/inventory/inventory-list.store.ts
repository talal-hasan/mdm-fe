import { Injectable, computed, inject, signal, afterNextRender } from '@angular/core';
import { Inventory } from './inventory';
import { Item, ItemFilters, ItemListQuery } from './inventory.types';

@Injectable()
export class InventoryListStore {
  private readonly api = inject(Inventory);

  readonly query = signal<ItemListQuery>({
    filters: {},
    sort: { field: 'modified', dir: 'desc' },
    pageSize: 50,
  });
  readonly items = signal<Item[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);

  private readonly nextCursor = signal<string | null>(null);
  readonly hasMore = computed(() => this.nextCursor() !== null);

  constructor() {
    afterNextRender(() => {
      void this.reload();
    });
  }

  async reload(): Promise<void> {
    this.loading.set(true);
    const res = await this.api.list({ ...this.query(), cursor: undefined });
    this.items.set(res.items);
    this.total.set(res.total);
    this.nextCursor.set(res.nextCursor);
    this.loading.set(false);
  }

  async loadMore(): Promise<void> {
    if (this.loading() || !this.hasMore()) return;
    this.loading.set(true);
    const res = await this.api.list({ ...this.query(), cursor: this.nextCursor()! });
    this.items.update((c) => [...c, ...res.items]);
    this.nextCursor.set(res.nextCursor);
    this.loading.set(false);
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