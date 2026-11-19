import { Injectable, inject, signal } from '@angular/core';
import { CmsInventory, CmsInventoryClientFilter, CmsInventoryItem, CmsInventoryQuery, localDay } from './cms-inventory';

export type CmsListMode = 'inventory' | 'requested';

// With a browser-side column filter on, one raw page can hold few matches
// or none. Up to this many raw pages are fetched per reload / Load more to
// fill a page of results, rather than showing an empty list with a Load
// more button under it.
const MAX_CHAINED_PAGES = 10;

@Injectable()
export class CmsInventoryListStore {
  private readonly api = inject(CmsInventory);

  readonly mode = signal<CmsListMode>('inventory');

  /** Server-side search / filter / sort. Default sort matches the backend's
   *  own default: most recently modified first. */
  readonly query = signal<CmsInventoryQuery>({ sortBy: 'dateModified', sortDirection: 'desc' });

  /** Column filters the API cannot apply -- see CmsInventoryClientFilter. */
  readonly clientFilter = signal<CmsInventoryClientFilter>({});

  private searchTimer?: ReturnType<typeof setTimeout>;
  readonly pageSize = signal(50);
  readonly items = signal<CmsInventoryItem[]>([]);
  readonly loading = signal(false);
  // Tracks whether more RAW pages exist on the server — independent of how
  // many of those raw items actually match the current mode's filter,
  // since the backend has no syncStatus query param to filter server-side.
  // A page can legitimately yield zero matches; that's fine — the user
  // controls pacing via "Load more", one real page per click, no chaining
  // (except while a client-side column filter is on, see MAX_CHAINED_PAGES).
  readonly hasMore = signal(false);

  private nextRawPage = 0;
  private everLoaded = false;
  // Bumped on every reload, so a slow chained load that a newer one has
  // superseded stops instead of appending stale rows.
  private generation = 0;

  private matches(item: CmsInventoryItem): boolean {
    const inMode = this.mode() === 'requested' ? !this.api.isSynced(item) : this.api.isSynced(item);
    return inMode && this.matchesClientFilter(item);
  }

  private matchesClientFilter(item: CmsInventoryItem): boolean {
    const f = this.clientFilter();
    if (f.zdhcLevel) {
      if (f.zdhcLevel === 'NONE' ? item.zdhcLevel != null : item.zdhcLevel !== f.zdhcLevel) return false;
    }
    if (f.modifiedOn && localDay(item.updatedAt) !== f.modifiedOn) return false;
    if (f.statusUpdatedOn && localDay(item.currentStatusCreatedAt) !== f.statusUpdatedOn) return false;
    return true;
  }

  private hasClientFilter(): boolean {
    const f = this.clientFilter();
    return !!(f.zdhcLevel || f.modifiedOn || f.statusUpdatedOn);
  }

  setMode(mode: CmsListMode): void {
    if (this.everLoaded && this.mode() === mode) return;
    this.everLoaded = true;
    this.mode.set(mode);
    void this.reload();
  }

  setPageSize(size: number): void {
    this.pageSize.set(size);
    void this.reload();
  }

  /** Text fields debounce so typing does not fire a request per keystroke;
   *  selects and sort apply immediately. */
  patchQuery(patch: Partial<CmsInventoryQuery>, debounce = false): void {
    this.query.update((q) => ({ ...q, ...patch }));
    clearTimeout(this.searchTimer);
    if (debounce) {
      this.searchTimer = setTimeout(() => void this.reload(), 300);
    } else {
      void this.reload();
    }
  }

  patchClientFilter(patch: Partial<CmsInventoryClientFilter>): void {
    this.clientFilter.update((f) => ({ ...f, ...patch }));
    clearTimeout(this.searchTimer);
    void this.reload();
  }

  /** Click a column: first click sorts descending, clicking the same column
   *  again flips direction. */
  toggleSort(field: string): void {
    const q = this.query();
    const dir = q.sortBy === field && q.sortDirection === 'desc' ? 'asc' : 'desc';
    this.patchQuery({ sortBy: field, sortDirection: dir });
  }

  async reload(): Promise<void> {
    const gen = ++this.generation;
    this.loading.set(true);
    this.nextRawPage = 0;
    this.items.set([]);
    try {
      await this.fetchMatches(gen);
    } finally {
      if (gen === this.generation) this.loading.set(false);
    }
  }

  async loadMore(): Promise<void> {
    if (this.loading() || !this.hasMore()) return;
    const gen = this.generation;
    this.loading.set(true);
    try {
      await this.fetchMatches(gen);
    } finally {
      if (gen === this.generation) this.loading.set(false);
    }
  }

  /** Fetches the next raw page -- or, with a client-side filter on, as
   *  many as it takes to find a page's worth of matches -- and appends
   *  what matches. */
  private async fetchMatches(gen: number): Promise<void> {
    const chain = this.hasClientFilter() ? MAX_CHAINED_PAGES : 1;
    let found = 0;
    for (let i = 0; i < chain; i++) {
      const res = await this.api.fetchPage(this.nextRawPage, this.pageSize(), this.query());
      if (gen !== this.generation) return;
      const hits = res.items.filter((it) => this.matches(it));
      this.items.update((cur) => [...cur, ...hits]);
      this.hasMore.set(!res.last);
      this.nextRawPage += 1;
      found += hits.length;
      if (res.last || found >= this.pageSize()) break;
    }
  }
}
