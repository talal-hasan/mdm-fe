import { Injectable, signal } from '@angular/core';
import { MASTER_DATA, MdEntity, MdRecord, entityByKey } from './master-data.config';

export interface AddResult {
  ok: boolean;
  error?: string;
  record?: MdRecord;
}

@Injectable({ providedIn: 'root' })
export class MasterDataStore {
  /**
   * PRODUCTION: back each list with GET /api/masterdata/{lov} and POST to add.
   * Keep the trimmed/case-insensitive uniqueness guard server-side too.
   */
  private readonly data = signal<Record<string, MdRecord[]>>(seed());

  list(key: string): MdRecord[] {
    return this.data()[key] ?? [];
  }

  count(key: string): number {
    return this.list(key).length;
  }

  refLabel(refKey: string, id: unknown): string {
    const ent = entityByKey(refKey);
    const rec = this.list(refKey).find((r) => r.id === id);
    return ent && rec ? ent.display(rec) : '—';
  }

  add(entity: MdEntity, draft: Record<string, unknown>): AddResult {
    const sig = entity.unique(draft as MdRecord).trim().toLowerCase();
    const dup = this.list(entity.key).some((r) => entity.unique(r).trim().toLowerCase() === sig);
    if (dup) return { ok: false, error: `This ${entity.label.toLowerCase()} already exists.` };

    const record: MdRecord = { id: `${entity.key}-${Date.now()}`, ...draft };
    this.data.update((d) => ({ ...d, [entity.key]: [record, ...(d[entity.key] ?? [])] }));
    return { ok: true, record };
  }
}

function seed(): Record<string, MdRecord[]> {
  const empty: Record<string, MdRecord[]> = {};
  for (const e of MASTER_DATA) empty[e.key] = [];
  return {
    ...empty,
    countType: [
      { id: 'ct-ne', value: 'NE' },
      { id: 'ct-nm', value: 'NM' },
      { id: 'ct-den', value: 'Denier' },
      { id: 'ct-tex', value: 'Tex' },
    ],
    count: [
      { id: 'cn-1', value: '20', countTypeId: 'ct-ne' },
      { id: 'cn-2', value: '30', countTypeId: 'ct-ne' },
      { id: 'cn-3', value: '150', countTypeId: 'ct-den' },
    ],
    process: [
      { id: 'pr-1', name: 'CDD', groups: ['Spun Yarns'] },
      { id: 'pr-2', name: 'OE', groups: ['Spun Yarns', 'Third Party Yarn'] },
    ],
    color: [
      { id: 'col-white', name: 'White' },
      { id: 'col-black', name: 'Black' },
      { id: 'col-navy', name: 'Navy' },
    ],
    shade: [
      { id: 'sh-1', name: 'Navy 4874', colorId: 'col-navy' },
      { id: 'sh-2', name: 'White 1621', colorId: 'col-white' },
    ],
  };
}