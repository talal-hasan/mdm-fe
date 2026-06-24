import { Component, computed, inject, signal } from '@angular/core';
import { MASTER_DATA, MdEntity, MdField, MdRecord } from './master-data.config';
import { MasterDataStore } from './master-data-store';

@Component({
  selector: 'app-master-data',
  templateUrl: './master-data.html',
  styleUrl: './master-data.scss',
})
export class MasterData {
  protected store = inject(MasterDataStore);
  protected readonly entities = MASTER_DATA;

  protected activeKey = signal(MASTER_DATA[0].key);
  protected active = computed<MdEntity>(() => MASTER_DATA.find((e) => e.key === this.activeKey())!);

  protected filter = signal('');
  protected showAdd = signal(false);
  protected error = signal('');
  protected flashId = signal<string | null>(null);

  protected draft = signal<Record<string, unknown>>({});

  protected rows = computed<MdRecord[]>(() => {
    const q = this.filter().trim().toLowerCase();
    const list = this.store.list(this.activeKey());
    if (!q) return list;
    const e = this.active();
    return list.filter((r) =>
      e.columns.some((c) => this.cell(r, c.key, c.kind, c.ref).toLowerCase().includes(q)),
    );
  });

  protected valid = computed(() => {
    const d = this.draft();
    return this.active().fields.every((f) => {
      const v = d[f.key];
      if (f.type === 'tags') return Array.isArray(v) && v.length > 0;
      return v != null && String(v).trim() !== '';
    });
  });

  protected setActive(key: string): void {
    this.activeKey.set(key);
    this.filter.set('');
    this.showAdd.set(false);
    this.error.set('');
    this.draft.set({});
  }

  protected openAdd(): void {
    const init: Record<string, unknown> = {};
    for (const f of this.active().fields) init[f.key] = f.type === 'tags' ? [] : '';
    this.draft.set(init);
    this.error.set('');
    this.showAdd.set(true);
  }

  protected cancelAdd(): void {
    this.showAdd.set(false);
    this.error.set('');
  }

  protected setField(key: string, val: unknown): void {
    this.draft.update((d) => ({ ...d, [key]: val }));
    this.error.set('');
  }

  protected toggleTag(key: string, val: string): void {
    const cur = (this.draft()[key] as string[]) ?? [];
    this.setField(key, cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val]);
  }

  protected hasTag(key: string, val: string): boolean {
    return ((this.draft()[key] as string[]) ?? []).includes(val);
  }

  protected refOptions(field: MdField): MdRecord[] {
    return field.ref ? this.store.list(field.ref) : [];
  }

  protected refOptionLabel(field: MdField, r: MdRecord): string {
    const ent = MASTER_DATA.find((e) => e.key === field.ref);
    return ent ? ent.display(r) : '';
  }

  protected submit(): void {
    const e = this.active();
    const clean: Record<string, unknown> = {};
    for (const f of e.fields) {
      const v = this.draft()[f.key];
      clean[f.key] = typeof v === 'string' ? v.trim() : v;
    }
    const res = this.store.add(e, clean);
    if (!res.ok) {
      this.error.set(res.error ?? 'Could not add.');
      return;
    }
    this.flashId.set(res.record!.id);
    setTimeout(() => this.flashId.set(null), 1100);
    this.openAdd(); // reset fields, keep panel open for rapid entry
  }

  protected cell(r: MdRecord, key: string, kind: string, ref?: string): string {
    const v = r[key];
    if (kind === 'ref') return this.store.refLabel(ref!, v);
    if (kind === 'tags') return ((v as string[]) ?? []).join(', ');
    return String(v ?? '');
  }

  protected tagsOf(r: MdRecord, key: string): string[] {
    return (r[key] as string[]) ?? [];
  }

  protected asInput = (e: Event) => e.target as HTMLInputElement;
  protected asSelect = (e: Event) => e.target as HTMLSelectElement;
}