import { Item, ItemPage } from './inventory.types';

/** A date as an <input type="date"> gives it: YYYY-MM-DD, local time. */
export interface ModifiedRange {
  modifiedFrom?: string;
  modifiedTo?: string;
}

/** Start of the given local day (YYYY-MM-DD) in epoch ms, or null if blank/invalid. */
function dayStart(day: string | undefined): number | null {
  if (!day) return null;
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d).getTime();
}

/**
 * Whether the item's modified date falls inside the range, whole days
 * inclusive at both ends. An open end is unbounded. An item with no
 * modified date never matches once a bound is set.
 *
 * The list API has no documented date criterion, so this runs in the
 * browser over the rows already loaded -- like the CMS list's date filter.
 */
export function matchesModified(item: Item, range: ModifiedRange): boolean {
  const from = dayStart(range.modifiedFrom);
  const to = dayStart(range.modifiedTo);
  if (from === null && to === null) return true;
  const at = item.modifiedAt;
  if (at == null) return false;
  if (from !== null && at < from) return false;
  if (to !== null && at >= to + 24 * 60 * 60 * 1000) return false;
  return true;
}

/** The API sends epoch seconds or milliseconds; normalise to milliseconds. */
export function toEpochMs(raw: unknown): number | null {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return null;
  return n < 1e11 ? n * 1000 : n;
}

// Export paging: rows per request, and requests in flight at once.
export const EXPORT_PAGE_SIZE = 1000;
const EXPORT_PARALLEL = 4;

/**
 * Reads a list from the first page to the last. `fetchPage` asks for
 * EXPORT_PAGE_SIZE rows; a server that returns fewer per page is still read
 * to the end, since only its `last` flag stops the walk.
 */
export async function fetchAllItems(
  fetchPage: (pageNumber: number) => Promise<ItemPage>,
  onProgress: (fetched: number) => void = () => {},
): Promise<Item[]> {
  // Keyed by oid: rows that move between pages mid-export come back twice.
  const out = new Map<number, Item>();
  for (let page = 0; ; page += EXPORT_PARALLEL) {
    const batch = await Promise.all(
      Array.from({ length: EXPORT_PARALLEL }, (_, i) =>
        // One retry, so a single dropped request doesn't lose the export.
        fetchPage(page + i).catch(() => fetchPage(page + i)),
      ),
    );
    for (const res of batch) for (const item of res.items) out.set(item.oid, item);
    onProgress(out.size);
    if (batch.some((res) => res.last)) return [...out.values()];
  }
}

export interface ItemExportOptions {
  /** Adds the Item type column (Datatex lists carry it). */
  datatex: boolean;
  /** File name without extension. */
  baseName: string;
}

/**
 * Downloads the given rows as .xlsx.
 * The writer is imported on demand so it stays out of the main bundle.
 */
export async function exportItemsToExcel(items: Item[], opts: ItemExportOptions): Promise<string> {
  const { default: writeXlsxFile } = await import('write-excel-file/universal-single-thread');

  const head = (value: string) => ({ value, fontWeight: 'bold' as const });
  const columns = [
    { label: 'Item code', width: 18, get: (i: Item) => i.itemCode },
    ...(opts.datatex ? [{ label: 'Item type', width: 12, get: (i: Item) => i.itemTypeCode ?? i.itemType }] : []),
    { label: 'Description', width: 60, get: (i: Item) => i.description },
    { label: 'UOM', width: 8, get: (i: Item) => i.uom },
    { label: 'Stage', width: 18, get: (i: Item) => i.itemStage },
    { label: 'Active', width: 10, get: (i: Item) => (i.isActive ? 'Active' : 'Inactive') },
    { label: 'Modified', width: 22, get: (i: Item) => i.modified ?? '' },
  ];

  const rows = [
    columns.map((c) => head(c.label)),
    ...items.map((i) => columns.map((c) => ({ value: String(c.get(i) ?? '') }))),
  ];

  const blob = await writeXlsxFile(rows, { columns: columns.map((c) => ({ width: c.width })) }).toBlob();

  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const name = `${opts.baseName}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.xlsx`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}
