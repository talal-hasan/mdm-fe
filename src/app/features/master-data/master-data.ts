import { Component, computed, effect, inject, signal } from '@angular/core';
import { Permission } from '../../core/auth/permission';
import { SourceContext } from '../../core/auth/source-context';
import { MasterDataStore } from './master-data-store';
import { MASTER_DATA, MdEntity } from './master-data.config';
import { DatatexCreateStagingLovBody, DatatexUpdateStagingLovBody, LovHistoryEntry, LovStage, StagingLov, StagingLovItem } from './staging-lov';

type WorkflowKind = 'submit' | 'approve' | 'reject';
type View = 'confirmed' | 'staging';

const STAGE_OPTIONS: LovStage[] = ['DRAFT', 'INPROCESS', 'APPROVED', 'AUTOAPPROVED', 'REJECT'];

@Component({
  selector: 'app-master-data',
  templateUrl: './master-data.html',
  styleUrl: './master-data.scss',
})
export class MasterData {
  protected store = inject(MasterDataStore);
  private stagingApi = inject(StagingLov);
  protected perms = inject(Permission);
  protected sourceCtx = inject(SourceContext);

  protected readonly stageOptions = STAGE_OPTIONS;

  // Confirmed = all entities (read-only). Staging = the creatable ones only
  // — for Oracle, Content and Ratio never go through the staging workflow;
  // for Datatex, every entity is creatable.
  protected readonly allEntities = computed(() => this.store.entities());
  protected readonly confirmedEntities = computed(() => this.allEntities());
  protected readonly stagingEntities = computed(() => this.allEntities().filter((e) => e.creatable));

  protected view = signal<View>('confirmed');
  protected confirmedKey = signal(MASTER_DATA[0].key);
  protected stagingKey = signal(MASTER_DATA[0].key);

  protected activeKey = computed(() => (this.view() === 'confirmed' ? this.confirmedKey() : this.stagingKey()));
  protected active = computed<MdEntity>(
    () => this.allEntities().find((e) => e.key === this.activeKey()) ?? this.allEntities()[0],
  );

  constructor() {
    // Switching source (top-bar switcher) swaps allEntities() entirely —
    // Oracle's 'countType' key has no Datatex counterpart and vice versa.
    // Reset to that list's first entry rather than silently falling back
    // via active()'s `?? allEntities()[0]` while confirmedKey/stagingKey
    // still point at a key that no longer renders as selected anywhere.
    effect(() => {
      const list = this.allEntities();
      if (!list.find((e) => e.key === this.confirmedKey())) this.confirmedKey.set(list[0]?.key ?? '');
      const stagingList = list.filter((e) => e.creatable);
      if (!stagingList.find((e) => e.key === this.stagingKey())) this.stagingKey.set(stagingList[0]?.key ?? '');
    });

    effect(() => {
      this.sourceCtx.active(); // tracked — reload on source switch, not just on init
      void this.store.loadAll();
    });
  }

  protected filter = signal('');
  protected readonly pageSizes = [25, 50, 100];
  protected approvedPageSize = signal(50);
  protected approvedVisible = signal(50);
  protected pendingPageSize = signal(50);
  protected pendingVisible = signal(50);

  // ── Add/Edit drawer ──────────────────────────────────────────────────
  protected showAdd = signal(false);
  protected editingOid = signal<number | null>(null);
  protected draft = signal<Record<string, unknown>>({});
  protected addError = signal<string | null>(null);
  protected addSubmitting = signal(false);

  // ── Workflow confirm dialog ─────────────────────────────────────────
  protected workflowTarget = signal<{ row: StagingLovItem; kind: WorkflowKind } | null>(null);
  protected workflowComments = signal('');
  protected workflowError = signal<string | null>(null);
  protected flashOid = signal<number | null>(null);
  protected notice = signal<string | null>(null);
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  // ── History panel ────────────────────────────────────────────────
  protected historyTarget = signal<StagingLovItem | null>(null);
  protected historyEntries = signal<LovHistoryEntry[]>([]);
  protected historyLoading = signal(false);
  protected historyError = signal<string | null>(null);

  protected async openHistory(row: StagingLovItem): Promise<void> {
    this.historyTarget.set(row);
    this.historyEntries.set([]);
    this.historyError.set(null);
    this.historyLoading.set(true);
    try {
      const entries = await this.stagingApi.history(row.oid);
      // Newest first
      this.historyEntries.set([...entries].sort((a, b) => b.performedAt.localeCompare(a.performedAt)));
    } catch {
      this.historyError.set('Could not load history for this entry.');
    } finally {
      this.historyLoading.set(false);
    }
  }

  protected closeHistory(): void {
    this.historyTarget.set(null);
  }

  // Fields that are internal bookkeeping / never meaningful to show as a
  // "change" in the timeline — everything else in the snapshot is diffed.
  private static readonly DIFF_IGNORE = new Set([
    'oid', 'segmentNo', 'isSync', 'isActive',
    'requestedByEmployeeCode', 'requestedByEmployeeName',
    'lastModifiedByEmployeeCode', 'lastModifiedByEmployeeName',
  ]);

  protected fieldDiff(entry: LovHistoryEntry): { field: string; before: string; after: string }[] {
    if (!entry.beforeSnapshot || !entry.afterSnapshot) return [];
    let before: Record<string, unknown>;
    let after: Record<string, unknown>;
    try {
      before = JSON.parse(entry.beforeSnapshot);
      after = JSON.parse(entry.afterSnapshot);
    } catch {
      return [];
    }

    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const out: { field: string; before: string; after: string }[] = [];
    for (const key of keys) {
      if (MasterData.DIFF_IGNORE.has(key)) continue;
      const b = before[key];
      const a = after[key];
      if (JSON.stringify(b) === JSON.stringify(a)) continue;
      out.push({ field: this.humanizeField(key), before: this.fmtSnapshotValue(b), after: this.fmtSnapshotValue(a) });
    }
    return out;
  }

  private humanizeField(key: string): string {
    const spaced = key.replace(/([A-Z])/g, ' $1').trim();
    return spaced.charAt(0).toUpperCase() + spaced.slice(1);
  }

  private fmtSnapshotValue(v: unknown): string {
    if (v == null || v === '') return '—';
    if (Array.isArray(v)) return v.length ? v.join(', ') : '—';
    return String(v);
  }

  protected actionLabel(actionType: string): string {
    switch (actionType) {
      case 'CREATE': return 'Created';
      case 'UPDATE': return 'Edited';
      case 'SUBMIT': return 'Submitted for review';
      case 'APPROVE': return 'Approved';
      case 'AUTOAPPROVE': return 'Auto-approved';
      case 'REJECT': return 'Rejected';
      default: return actionType;
    }
  }

  protected actionDotClass(actionType: string): string {
    switch (actionType) {
      case 'APPROVE':
      case 'AUTOAPPROVE': return 'ok';
      case 'REJECT': return 'bad';
      case 'SUBMIT': return 'warn';
      default: return 'muted'; // CREATE, UPDATE
    }
  }

  protected showNotice(msg: string): void {
    clearTimeout(this.noticeTimer);
    this.notice.set(msg);
    this.noticeTimer = setTimeout(() => this.notice.set(null), 3000);
  }

  protected canCreate = computed(() => this.perms.canAny(['masterdata.manage', 'masterdata.create']));
  protected canSubmit = computed(() => this.perms.canAny(['masterdata.manage', 'masterdata.submit']));
  protected canReview = computed(() => this.perms.canAny(['masterdata.manage', 'masterdata.approve']));

  protected approvedRowsAll = computed(() => {
    const q = this.filter().trim().toLowerCase();
    const list = this.store.approvedList(this.activeKey());
    if (!q) return list;
    return list.filter((r) => r.label.toLowerCase().includes(q));
  });

  protected approvedRows = computed(() => this.approvedRowsAll().slice(0, this.approvedVisible()));
  protected approvedHasMore = computed(() => this.approvedVisible() < this.approvedRowsAll().length);

  protected pendingRowsAll = computed<StagingLovItem[]>(() => {
    const q = this.filter().trim().toLowerCase();
    const list = this.store.pendingList(this.activeKey());
    if (!q) return list;
    return list.filter((r) => r.name.toLowerCase().includes(q));
  });

  protected pendingRows = computed(() => this.pendingRowsAll().slice(0, this.pendingVisible()));
  protected pendingHasMore = computed(() => this.pendingVisible() < this.pendingRowsAll().length);

  protected loadMoreApproved(): void {
    this.approvedVisible.update((v) => v + this.approvedPageSize());
  }

  protected loadMorePending(): void {
    this.pendingVisible.update((v) => v + this.pendingPageSize());
  }

  protected setApprovedPageSize(size: number): void {
    this.approvedPageSize.set(size);
    this.approvedVisible.set(size);
  }

  protected setPendingPageSize(size: number): void {
    this.pendingPageSize.set(size);
    this.pendingVisible.set(size);
  }

  protected refEntityLabel = computed(() => {
    const f = this.active().fields.find((f) => f.type === 'ref');
    return f ? MASTER_DATA.find((e) => e.key === f.ref)?.label ?? '' : '';
  });

  // ── View / tab switching ────────────────────────────────────────────
  protected setView(v: View): void {
    this.view.set(v);
    this.filter.set('');
    this.showAdd.set(false);
    this.approvedVisible.set(this.approvedPageSize());
    this.pendingVisible.set(this.pendingPageSize());
  }

  protected setActive(key: string): void {
    if (this.view() === 'confirmed') this.confirmedKey.set(key);
    else this.stagingKey.set(key);
    this.filter.set('');
    this.showAdd.set(false);
    this.addError.set(null);
    this.approvedVisible.set(this.approvedPageSize());
    this.pendingVisible.set(this.pendingPageSize());
    if (this.view() === 'staging') void this.store.reloadEntity(key);
  }

  protected onFilterInput(value: string): void {
    this.filter.set(value);
    this.approvedVisible.set(this.approvedPageSize());
    this.pendingVisible.set(this.pendingPageSize());
  }

  protected onStageFilterChange(stage: string): void {
    this.store.setStageFilter((stage as LovStage) || '');
    void this.store.reloadEntity(this.activeKey());
  }

  // ── Add / Edit flow ──────────────────────────────────────────────────
  protected openAdd(): void {
    const init: Record<string, unknown> = {};
    for (const f of this.active().fields) init[f.key] = f.type === 'yarnGroups' ? [] : '';
    this.draft.set(init);
    this.editingOid.set(null);
    this.addError.set(null);
    this.showAdd.set(true);
  }

  protected openEdit(row: StagingLovItem): void {
    const init: Record<string, unknown> = { name: row.name };
    for (const f of this.active().fields) {
      if (f.key === 'name') continue;
      if (f.key === 'oidParent') init['oidParent'] = row.oidParent ?? '';
      if (f.key === 'yarnGroupOids') init['yarnGroupOids'] = row.yarnGroupOids ?? [];
    }
    this.draft.set(init);
    this.editingOid.set(row.oid);
    this.addError.set(null);
    this.showAdd.set(true);
  }

  protected canEditRow(row: StagingLovItem): boolean {
    return (row.lovStage === 'DRAFT' || row.lovStage === 'REJECT') && this.canCreate();
  }

  protected cancelAdd(): void {
    this.showAdd.set(false);
    this.addError.set(null);
    this.editingOid.set(null);
  }

  protected setDraftValue(key: string, value: unknown): void {
    this.draft.update((d) => ({ ...d, [key]: value }));
  }

  protected toggleYarnGroup(oid: number): void {
    this.draft.update((d) => {
      const cur = (d['yarnGroupOids'] as number[]) ?? [];
      const next = cur.includes(oid) ? cur.filter((x) => x !== oid) : [...cur, oid];
      return { ...d, yarnGroupOids: next };
    });
  }

  protected isYarnGroupSelected(oid: number): boolean {
    return ((this.draft()['yarnGroupOids'] as number[]) ?? []).includes(oid);
  }

  protected draftValid = computed(() => {
    const d = this.draft();
    return this.active().fields.every((f) => {
      if (!f.required) return true;
      const v = d[f.key];
      return v != null && String(v).trim() !== '';
    });
  });

  protected async submitAdd(): Promise<void> {
    if (!this.draftValid() || this.addSubmitting()) return;
    const entity = this.active();
    const editingOid = this.editingOid();
    const d = this.draft();
    const name = String(d['name'] ?? '');
    const employeeCode = this.perms.username() || 'unknown';
    const employeeName = this.perms.fullName() || this.perms.username() || 'Unknown';

    this.addSubmitting.set(true);
    this.addError.set(null);
    try {
      let res: { ok: boolean; error?: string };

      if (entity.uggCode) {
        // Datatex: description is the primary field, no parent-ref/yarn-groups.
        if (editingOid != null) {
          const body: DatatexUpdateStagingLovBody = { description: name, employeeCode, employeeName };
          res = await this.store.updateDatatex(entity, editingOid, body);
        } else {
          const body: DatatexCreateStagingLovBody = { uggCode: entity.uggCode, description: name, employeeCode, employeeName };
          res = await this.store.createDatatex(entity, body);
        }
      } else {
        const commonFields = {
          name,
          oidParent: d['oidParent'] ? String(d['oidParent']) : undefined,
          yarnGroupOids: (d['yarnGroupOids'] as number[]) ?? undefined,
          employeeCode,
          employeeName,
        };
        if (editingOid != null) {
          res = await this.store.update(entity, editingOid, commonFields);
        } else {
          const segmentNo = this.store.segmentNoFor(entity);
          if (segmentNo == null) {
            this.addError.set('Could not resolve the segment number for this entity. Please retry once segments load.');
            this.addSubmitting.set(false);
            return;
          }
          res = await this.store.create(entity, { ...commonFields, segmentNo: String(segmentNo) });
        }
      }

      if (res.ok) {
        this.showAdd.set(false);
        this.showNotice(editingOid != null ? 'Changes saved.' : `${entity.label} created as a draft.`);
        this.editingOid.set(null);
      } else {
        this.addError.set(res.error ?? 'Could not save this entry.');
      }
    } finally {
      this.addSubmitting.set(false);
    }
  }

  // ── Workflow actions ──────────────────────────────────────────────
  protected canSubmitRow(row: StagingLovItem): boolean {
    return (row.lovStage === 'DRAFT' || row.lovStage === 'REJECT') && this.canSubmit();
  }
  protected canReviewRow(row: StagingLovItem): boolean {
    return row.lovStage === 'INPROCESS' && this.canReview();
  }

  protected openWorkflow(row: StagingLovItem, kind: WorkflowKind): void {
    this.workflowTarget.set({ row, kind });
    this.workflowComments.set('');
    this.workflowError.set(null);
  }

  protected closeWorkflow(): void {
    this.workflowTarget.set(null);
  }

  protected async confirmWorkflow(): Promise<void> {
    const target = this.workflowTarget();
    if (!target) return;
    const entity = this.active();
    const body = {
      employeeCode: this.perms.username() || 'unknown',
      employeeName: this.perms.fullName() || this.perms.username() || 'Unknown',
      comments: this.workflowComments() || undefined,
    };

    this.workflowError.set(null);
    const call =
      target.kind === 'submit'
        ? this.store.submit(entity, target.row.oid, body)
        : target.kind === 'approve'
          ? this.store.approve(entity, target.row.oid, body)
          : this.store.reject(entity, target.row.oid, body);

    const res = await call;
    if (res.ok) {
      this.flashOid.set(target.row.oid);
      const verb = target.kind === 'submit' ? 'submitted for review' : target.kind === 'approve' ? 'approved' : 'rejected';
      this.showNotice(`"${target.row.name}" was ${verb}.`);
      setTimeout(() => this.flashOid.set(null), 1200);
      this.workflowTarget.set(null);
    } else {
      this.workflowError.set(res.error ?? 'Action failed. Please try again.');
    }
  }

  protected stageClass(stage: string): string {
    switch (stage) {
      case 'APPROVED':
      case 'AUTOAPPROVED': return 'ok';
      case 'INPROCESS': return 'warn';
      case 'REJECT': return 'bad';
      default: return 'muted'; // DRAFT
    }
  }

  protected oidStr(oid: number): string {
    return String(oid);
  }

  protected fmtDate(iso: string | null): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
}
