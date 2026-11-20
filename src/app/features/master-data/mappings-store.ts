import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { ErpSync } from '../system/erp-sync';
import {
  YarnCountMapping,
  YarnMapping,
  YarnMappingBody,
  YarnMappingKind,
} from './yarn-count-mapping';

export interface MappingDraft {
  formType: string;
  oidYarnGroup: string;
  /** oidYarnCount for a Count mapping, oidCountType for a Count Type mapping. */
  valueOid: string;
}

const PAGE_SIZE = 50;

/**
 * State and actions for the Master Data "Mappings" view: which Count / Count
 * Type values are offered for which form + yarn group. Mappings take effect
 * immediately (no staging workflow) and stay editable after creation.
 */
@Injectable({ providedIn: 'root' })
export class MappingsStore {
  private readonly api = inject(YarnCountMapping);
  private readonly erp = inject(ErpSync);

  readonly kind = signal<YarnMappingKind>('count');

  // ── list ──────────────────────────────────────────────────────────
  readonly rows = signal<YarnMapping[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly formTypeFilter = signal('');
  readonly groupFilter = signal('');
  readonly searchFilter = signal('');
  private pageNumber = 0;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  /** Drops responses from a request that a newer one has superseded. */
  private requestId = 0;

  readonly hasMore = computed(() => this.rows().length < this.total());

  // ── value picker (all active counts / count types) ────────────────
  private readonly values = signal<Record<YarnMappingKind, { code: string; name: string }[]>>({
    count: [],
    countType: [],
  });
  readonly valueOptions = computed(() => this.values()[this.kind()]);

  // ── add / edit drawer ─────────────────────────────────────────────
  readonly showForm = signal(false);
  readonly editingOid = signal<number | null>(null);
  readonly draft = signal<MappingDraft>({ formType: '', oidYarnGroup: '', valueOid: '' });
  readonly saving = signal(false);
  readonly formError = signal<string | null>(null);
  readonly draftValid = computed(() => {
    const d = this.draft();
    return !!d.formType && !!d.oidYarnGroup && !!d.valueOid;
  });

  // ── delete confirm ────────────────────────────────────────────────
  readonly deleteTarget = signal<YarnMapping | null>(null);
  readonly deleting = signal(false);
  readonly deleteError = signal<string | null>(null);

  readonly notice = signal<string | null>(null);
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  valueOidOf(row: YarnMapping): string {
    return (this.kind() === 'count' ? row.oidYarnCount : row.oidCountType) ?? '';
  }

  valueNameOf(row: YarnMapping): string {
    return (this.kind() === 'count' ? row.countName : row.countType) || this.valueOidOf(row) || '—';
  }

  async open(): Promise<void> {
    await Promise.all([this.reload(), this.loadValues(this.kind())]);
  }

  async setKind(kind: YarnMappingKind): Promise<void> {
    if (kind === this.kind()) return;
    this.kind.set(kind);
    this.showForm.set(false);
    await Promise.all([this.reload(), this.loadValues(kind)]);
  }

  setFormTypeFilter(v: string): void {
    this.formTypeFilter.set(v);
    void this.reload();
  }

  setGroupFilter(v: string): void {
    this.groupFilter.set(v);
    void this.reload();
  }

  setSearch(v: string): void {
    this.searchFilter.set(v);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.reload(), 300);
  }

  async reload(): Promise<void> {
    this.pageNumber = 0;
    await this.fetchPage(false);
  }

  async loadMore(): Promise<void> {
    this.pageNumber++;
    await this.fetchPage(true);
  }

  private async fetchPage(append: boolean): Promise<void> {
    const id = ++this.requestId;
    this.loading.set(true);
    this.error.set(null);
    try {
      const res = await this.api.search(this.kind(), {
        formType: this.formTypeFilter() || undefined,
        oidYarnGroup: this.groupFilter() || undefined,
        search: this.searchFilter().trim() || undefined,
        pageNumber: this.pageNumber,
        pageSize: PAGE_SIZE,
      });
      if (id !== this.requestId) return;
      this.rows.update((cur) => (append ? [...cur, ...res.content] : res.content));
      this.total.set(res.totalElements);
    } catch (err) {
      if (id !== this.requestId) return;
      this.error.set(this.messageFor(err));
    } finally {
      if (id === this.requestId) this.loading.set(false);
    }
  }

  /** Imports the latest Counts / Count Types from Oracle, then reloads the
   *  picker -- a value approved moments ago is not in MDM until imported. */
  readonly syncing = signal(false);
  readonly syncNote = signal<string | null>(null);

  async syncValues(): Promise<void> {
    if (this.syncing()) return;
    const kind = this.kind();
    this.syncing.set(true);
    this.syncNote.set(null);
    try {
      await this.erp.importSegment(kind === 'count' ? 'count' : 'count-type');
      await this.loadValues(kind, true);
      this.syncNote.set('Synced from Oracle.');
    } catch (err) {
      this.syncNote.set(err instanceof Error ? err.message : 'Could not reach Oracle.');
    } finally {
      this.syncing.set(false);
    }
  }

  private async loadValues(kind: YarnMappingKind, force = false): Promise<void> {
    if (!force && this.values()[kind].length) return;
    try {
      const list = await this.api.listValues(kind);
      this.values.update((v) => ({ ...v, [kind]: list }));
    } catch (err) {
      this.error.set(this.messageFor(err));
    }
  }

  // ── add / edit ────────────────────────────────────────────────────
  openAdd(): void {
    this.draft.set({
      formType: this.formTypeFilter(),
      oidYarnGroup: this.groupFilter(),
      valueOid: '',
    });
    this.editingOid.set(null);
    this.formError.set(null);
    this.showForm.set(true);
  }

  openEdit(row: YarnMapping): void {
    this.draft.set({
      formType: row.formType,
      oidYarnGroup: String(row.oidYarnGroup),
      valueOid: this.valueOidOf(row),
    });
    this.editingOid.set(row.oid);
    this.formError.set(null);
    this.showForm.set(true);
  }

  closeForm(): void {
    this.showForm.set(false);
    this.formError.set(null);
  }

  patchDraft(patch: Partial<MappingDraft>): void {
    this.draft.update((d) => ({ ...d, ...patch }));
  }

  async save(): Promise<void> {
    if (!this.draftValid() || this.saving()) return;
    const d = this.draft();
    const body: YarnMappingBody = { formType: d.formType, oidYarnGroup: d.oidYarnGroup };
    if (this.kind() === 'count') body.oidYarnCount = d.valueOid;
    else body.oidCountType = d.valueOid;

    const oid = this.editingOid();
    this.saving.set(true);
    this.formError.set(null);
    try {
      if (oid != null) await this.api.update(this.kind(), oid, body);
      else await this.api.create(this.kind(), body);
      this.showForm.set(false);
      this.showNotice(oid != null ? 'Mapping updated.' : 'Mapping added.');
      await this.reload();
    } catch (err) {
      this.formError.set(this.messageFor(err));
    } finally {
      this.saving.set(false);
    }
  }

  // ── delete ────────────────────────────────────────────────────────
  askDelete(row: YarnMapping): void {
    this.deleteTarget.set(row);
    this.deleteError.set(null);
  }

  cancelDelete(): void {
    this.deleteTarget.set(null);
  }

  async confirmDelete(): Promise<void> {
    const t = this.deleteTarget();
    if (!t || this.deleting()) return;
    this.deleting.set(true);
    this.deleteError.set(null);
    try {
      await this.api.remove(this.kind(), t.oid);
      this.deleteTarget.set(null);
      this.showNotice('Mapping deleted.');
      await this.reload();
    } catch (err) {
      this.deleteError.set(this.messageFor(err));
    } finally {
      this.deleting.set(false);
    }
  }

  private showNotice(msg: string): void {
    this.notice.set(msg);
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => this.notice.set(null), 4000);
  }

  private messageFor(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      const body = err.error as { error?: { detail?: string }; message?: string } | null;
      return body?.error?.detail || body?.message || `Request failed (${err.status}).`;
    }
    return 'Something went wrong. Please try again.';
  }
}
