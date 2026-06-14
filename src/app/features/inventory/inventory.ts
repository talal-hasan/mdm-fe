import { Injectable } from '@angular/core';
import { Item, ItemListQuery, ItemPage, ItemStatus } from './inventory.types';

@Injectable({ providedIn: 'root' })
export class Inventory {
  private readonly all = seed();

  /**
   * PRODUCTION: replace with a real call, e.g.
   *   return firstValueFrom(this.http.get<ItemPage>(`${environment.apiBaseUrl}/api/items`, {
   *     params: { ...flattenFilters(q.filters), sort: `${q.sort.field},${q.sort.dir}`,
   *               cursor: q.cursor ?? '', size: q.pageSize } }));
   * Keyset cursor + append stays identical on the store side.
   */
  async list(q: ItemListQuery): Promise<ItemPage> {
    await new Promise((r) => setTimeout(r, 200));
    let rows = this.all.filter((it) => matches(it, q));
    rows = sortRows(rows, q);
    const start = q.cursor ? Number(q.cursor) : 0;
    const items = rows.slice(start, start + q.pageSize);
    const end = start + q.pageSize;
    return { items, nextCursor: end < rows.length ? String(end) : null, total: rows.length };
  }
}

function matches(it: Item, q: ItemListQuery): boolean {
  const f = q.filters;
  if (f.itemCode && !it.itemCode.toLowerCase().includes(f.itemCode.toLowerCase())) return false;
  if (f.description && !it.description.toLowerCase().includes(f.description.toLowerCase())) return false;
  if (f.finish && it.finish !== f.finish) return false;
  if (f.group && it.group !== f.group) return false;
  return true;
}

function sortRows(rows: Item[], q: ItemListQuery): Item[] {
  const { field, dir } = q.sort;
  const m = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = field === 'modified' ? (a.modified ?? '') : a.itemCode;
    const bv = field === 'modified' ? (b.modified ?? '') : b.itemCode;
    return av < bv ? -m : av > bv ? m : 0;
  });
}

function seed(): Item[] {
  const finishes = ['Rawwhite', 'Marl', 'Melange', 'Dyed'];
  const groups = ['Spun yarns', 'Filament yarn', 'Elastomeric yarns'];
  const statuses: ItemStatus[] = ['Active', 'Active', 'Active', 'PendingL2', 'Draft'];
  const out: Item[] = [];
  for (let i = 0; i < 600; i++) {
    out.push({
      itemCode: `PM.29-148-${(700 + i).toString().padStart(4, '0')}.LC`,
      description: `Header la low cut ${30 + (i % 20)}-${40 + (i % 20)} 2pp esp${4100 + (i % 50)}`,
      finish: finishes[i % finishes.length],
      group: groups[i % groups.length],
      modified: new Date(Date.now() - i * 86_400_000).toISOString(),
      status: statuses[i % statuses.length],
    });
  }
  return out;
}