import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, resource, signal, untracked } from '@angular/core';
import { FormTypes, FormTypeOption } from '../item-wizard/form-types';
import { MappingsStore } from './mappings-store';
import { Permission } from '../../core/auth/permission';
import { Access } from '../../core/auth/access';
import { SourceContext } from '../../core/auth/source-context';
import { MasterDataStore } from './master-data-store';
import { ErpSync, IMPORT_PATHS } from '../system/erp-sync';
import { MASTER_DATA, MdEntity } from './master-data.config';
import { DatatexCreateStagingLovBody, DatatexUpdateStagingLovBody, LovHistoryEntry, LovStage, StagingLov, StagingLovItem } from './staging-lov';
import { CmsMasterData } from '../cms/cms-master-data';
import { ContentComponentLovBody, ContentFiberBody } from '../item-wizard/content-master';
import { ApiDatatexHsCodeItem, HsCode } from '../item-wizard/hs-code';
import { ApiError } from '../item-wizard/api-error';
import { formatHsCode, isValidHsCode } from '../../core/format/hs-code';

type WorkflowKind = 'submit' | 'approve' | 'reject';
// 'hscodes' is Datatex only: the HS code catalog has no staging workflow.
// 'mappings' is Oracle only: Count / Count Type -> form + yarn group mappings.
type View = 'confirmed' | 'staging' | 'hscodes' | 'mappings';

const STAGE_OPTIONS: LovStage[] = ['DRAFT', 'INPROCESS', 'APPROVED', 'AUTOAPPROVED', 'REJECT'];

@Component({
  selector: 'app-master-data',
  imports: [CmsMasterData, DecimalPipe],
  templateUrl: './master-data.html',
  styleUrl: './master-data.scss',
})
export class MasterData {
  protected store = inject(MasterDataStore);
  private erp = inject(ErpSync);
  private stagingApi = inject(StagingLov);
  protected perms = inject(Permission);
  private access = inject(Access);
  protected sourceCtx = inject(SourceContext);
  private hsApi = inject(HsCode);
  private formTypesApi = inject(FormTypes);

  /** Form codes (RAW_WHITE, DYED_YARN, ...) from GET /inventory-items/form-types,
   *  offered when staging a Count / Count Type. */
  private formTypesRes = resource<FormTypeOption[], boolean>({
    // Must be non-undefined: an undefined `params` keeps a resource idle.
    params: () => true,
    loader: async () => this.formTypesApi.list().catch(() => []),
  });
  protected formTypeOptions = computed<FormTypeOption[]>(() => this.formTypesRes.value() ?? []);
  protected mp = inject(MappingsStore);

  protected formLabel(code: string): string {
    return this.formTypeOptions().find((t) => t.id === code)?.label ?? code;
  }
  protected isDatatex = computed(() => this.sourceCtx.active() === 'datatex-apparel');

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
      untracked(() => void this.store.loadAll());
    });

    // Only the list being looked at is fetched, when it is opened.
    effect(() => {
      const source = this.sourceCtx.active();
      const view = this.view();
      const key = this.activeKey();
      if (source === 'cms' || this.store.readySource() !== source) return;
      if (view !== 'confirmed' && view !== 'staging') return;
      if (!this.allEntities().some((e) => e.key === key)) return;
      untracked(() => void this.store.reloadEntity(key));
    });

    // HS codes is a Datatex-only view.
    effect(() => {
      if (!this.isDatatex() && this.view() === 'hscodes') this.view.set('confirmed');
      if (this.isDatatex() && this.view() === 'mappings') this.view.set('confirmed');
    });
  }

  protected filter = signal('');
  protected readonly pageSizes = [25, 50, 100];
  protected approvedPageSize = this.store.approvedPageSize;
  protected approvedVisible = signal(50);
  protected pendingPageSize = this.store.pendingPageSize;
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

  /**
   * Fiber, Certificate and Brand. Those rows come from the content-master
   * endpoints rather than /staging-lovs, which changes three things on
   * screen: there is no /history endpoint to open, there is no
   * Oracle-synced `code` column, and approval does not push to Oracle.
   */
  protected isContentEntity = computed(() => {
    const e = this.active();
    return !!e.componentLovType || !!e.contentFiber;
  });
  /** Certificate/Brand are identified by a code the user types; a fiber, by
   *  its name. */
  protected nameColumnLabel = computed(() => (this.active().componentLovType ? 'Code' : 'Name'));

  /** The field that identifies a new entry: Certificate/Brand by their
   *  code, every other list by its name/description. */
  protected identityKey = computed(() => (this.active().componentLovType ? 'lovCode' : 'name'));

  // Server-paged lists hold only the pages loaded so far, so for those the
  // Add drawer asks the API what already exists. A string, so that editing
  // the drawer's other fields doesn't repeat the request.
  private lookupParams = computed(() => {
    const key = this.activeKey();
    if (!this.showAdd() || !this.store.isServerSearched(key)) return undefined;
    return JSON.stringify([key, String(this.draft()[this.identityKey()] ?? '').trim().toUpperCase()]);
  });

  private lookupRes = resource({
    params: () => this.lookupParams(),
    loader: async ({ params, abortSignal }) => {
      // Waits out the typing before sending anything.
      await new Promise((done) => setTimeout(done, 300));
      if (abortSignal.aborted) return undefined;
      const [key, text] = JSON.parse(params) as [string, string];
      return { params, ...(await this.store.lookup(key, text)) };
    },
  });

  private lookup = computed(() => {
    const found = this.lookupRes.hasValue() ? this.lookupRes.value() : undefined;
    return found && found.params === this.lookupParams() ? found : undefined;
  });

  protected checkFailed = computed(() => !!this.lookupParams() && !!this.lookupRes.error());

  /** True until the API has answered for exactly what is typed. */
  protected checking = computed(() => !!this.lookupParams() && !this.lookup() && !this.checkFailed());

  /** Confirmed and staging values the typed one could clash with. A staging
   *  row being edited doesn't count against itself. */
  private candidates = computed<{ text: string; pending: boolean }[]>(() => {
    const key = this.activeKey();
    const editing = this.editingOid();
    const server = !!this.lookupParams();
    const approved = server ? (this.lookup()?.approved ?? []) : this.store.approvedList(key);
    const pending = server ? (this.lookup()?.pending ?? []) : this.store.pendingList(key);
    return [
      ...approved.flatMap((o) => [o.value, o.label]).map((text) => ({ text, pending: false })),
      ...pending
        .filter((p) => p.oid !== editing)
        .flatMap((p) => [p.name, p.lovCode ?? ''])
        .map((text) => ({ text, pending: true })),
    ];
  });

  /**
   * Every existing value, once each — shown under the identity field of the
   * Add drawer so the user can see what there is before creating something
   * new. It narrows to what contains the typed text; once nothing matches,
   * the value is unique and the list goes away.
   */
  protected existingValues = computed<{ text: string; pending: boolean }[]>(() => {
    const seen = new Set<string>();
    const out: { text: string; pending: boolean }[] = [];
    for (const c of this.candidates()) {
      const text = (c.text ?? '').trim();
      const k = text.toUpperCase();
      if (!text || seen.has(k)) continue;
      seen.add(k);
      out.push({ text, pending: c.pending });
    }
    return out.sort((a, b) => a.text.localeCompare(b.text));
  });

  /** An exact match (whole value, ignoring case) blocks saving — see draftValid. */
  protected nameMatches = computed<string[]>(() => {
    const typed = String(this.draft()[this.identityKey()] ?? '').trim().toUpperCase();
    if (!typed) return [];
    return this.existingValues()
      .filter((v) => v.text.toUpperCase() === typed)
      .map((v) => v.text);
  });

  protected filteredExisting = computed(() => {
    const typed = String(this.draft()[this.identityKey()] ?? '').trim().toUpperCase();
    const all = this.existingValues();
    return typed ? all.filter((v) => v.text.toUpperCase().includes(typed)) : all;
  });

  /** The drawer draws only this many; typing narrows the list. */
  protected readonly existingLimit = 200;
  protected shownExisting = computed(() => this.filteredExisting().slice(0, this.existingLimit));
  /** How many matching values there are in all, drawn or not. */
  protected existingTotal = computed(() => this.lookup()?.total ?? this.filteredExisting().length);

  protected isExactMatch(text: string): boolean {
    return text.toUpperCase() === String(this.draft()[this.identityKey()] ?? '').trim().toUpperCase();
  }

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

  // Oracle master-data pull. Bounded to one segment, and armed on first
  // click because it reaches ERP.
  protected importPath = computed(() => IMPORT_PATHS[this.activeKey()] ?? null);
  protected importArmed = signal(false);
  protected importing = signal(false);
  private importTimer: ReturnType<typeof setTimeout> | undefined;

  protected async importFromOracle(): Promise<void> {
    const path = this.importPath();
    if (!path || this.importing()) return;

    if (!this.importArmed()) {
      this.importArmed.set(true);
      clearTimeout(this.importTimer);
      this.importTimer = setTimeout(() => this.importArmed.set(false), 4000);
      return;
    }

    clearTimeout(this.importTimer);
    this.importArmed.set(false);
    this.importing.set(true);
    try {
      const msg = await this.erp.importSegment(path);
      this.showNotice(msg);
      await this.store.reloadEntity(this.activeKey());
    } catch (err) {
      this.showNotice(err instanceof Error ? err.message : 'Could not reach Oracle.');
    } finally {
      this.importing.set(false);
    }
  }

  /** Best-effort: a failed import leaves the approval standing and says so. */
  private async importAfterApprove(entityKey: string, name: string): Promise<void> {
    const path = IMPORT_PATHS[entityKey];
    if (!path) return;
    try {
      await this.erp.importSegment(path);
      await this.store.reloadEntity(entityKey);
      this.showNotice(`"${name}" was approved and imported from Oracle.`);
    } catch {
      this.showNotice(`"${name}" was approved, but the Oracle import failed. Use Sync from Oracle to retry.`);
    }
  }

  protected showNotice(msg: string): void {
    clearTimeout(this.noticeTimer);
    this.notice.set(msg);
    this.noticeTimer = setTimeout(() => this.notice.set(null), 3000);
  }

  // Per system and per entity (core/auth/access.ts): a system's requestors
  // create/submit its LOVs and its approvers review them; fibers, brands and
  // certificates (Oracle only -- Datatex entities are UGG codes) answer to
  // the sustainability role instead. Without a Yarn role the older
  // masterdata.* roles decide, as before.
  private accessKey = computed(() => (this.isDatatex() ? undefined : this.active().key));
  protected canCreate = computed(() => this.access.canCreateLovFor(this.sourceCtx.active(), this.accessKey()));
  protected canSubmit = computed(() => this.access.canSubmitLovFor(this.sourceCtx.active(), this.accessKey()));
  protected canReview = computed(() => this.access.canReviewLovFor(this.sourceCtx.active(), this.accessKey()));

  protected approvedRowsAll = computed(() => {
    const q = this.filter().trim().toLowerCase();
    const list = this.store.approvedList(this.activeKey());
    // Already narrowed by the API (see onFilterInput) -- a second, label-only
    // filter would hide matches the API found on code or OID.
    if (!q || this.store.isServerSearched(this.activeKey())) return list;
    return list.filter((r) => r.label.toLowerCase().includes(q));
  });

  // A server-paged list holds exactly what has been asked for, and its count
  // comes from the API. The others are whole, and revealed a page at a time.
  private approvedPaging = computed(() => this.store.pageInfo(this.activeKey(), 'approved'));
  private pendingPaging = computed(() => this.store.pageInfo(this.activeKey(), 'pending'));

  protected approvedRows = computed(() =>
    this.approvedPaging() ? this.approvedRowsAll() : this.approvedRowsAll().slice(0, this.approvedVisible()),
  );
  protected approvedTotal = computed(() => this.approvedPaging()?.total ?? this.approvedRowsAll().length);
  protected approvedHasMore = computed(
    () => this.approvedPaging()?.hasMore ?? this.approvedVisible() < this.approvedRowsAll().length,
  );

  protected pendingRowsAll = computed<StagingLovItem[]>(() => {
    const q = this.filter().trim().toLowerCase();
    const list = this.store.pendingList(this.activeKey());
    if (!q || this.store.isServerSearched(this.activeKey())) return list;
    return list.filter(
      (r) => r.name.toLowerCase().includes(q) || (r.description ?? '').toLowerCase().includes(q),
    );
  });

  protected pendingRows = computed(() =>
    this.pendingPaging() ? this.pendingRowsAll() : this.pendingRowsAll().slice(0, this.pendingVisible()),
  );
  protected pendingTotal = computed(() => this.pendingPaging()?.total ?? this.pendingRowsAll().length);
  protected pendingHasMore = computed(
    () => this.pendingPaging()?.hasMore ?? this.pendingVisible() < this.pendingRowsAll().length,
  );

  protected loadMoreApproved(): void {
    if (this.approvedPaging()) void this.store.loadMore(this.activeKey(), 'approved');
    else this.approvedVisible.update((v) => v + this.approvedPageSize());
  }

  protected loadMorePending(): void {
    if (this.pendingPaging()) void this.store.loadMore(this.activeKey(), 'pending');
    else this.pendingVisible.update((v) => v + this.pendingPageSize());
  }

  protected setApprovedPageSize(size: number): void {
    this.approvedPageSize.set(size);
    this.approvedVisible.set(size);
    if (this.approvedPaging()) void this.store.reloadEntity(this.activeKey());
  }

  protected setPendingPageSize(size: number): void {
    this.pendingPageSize.set(size);
    this.pendingVisible.set(size);
    if (this.pendingPaging()) void this.store.reloadEntity(this.activeKey());
  }

  protected refEntityLabel = computed(() => {
    const f = this.active().fields.find((f) => f.type === 'ref');
    return f ? MASTER_DATA.find((e) => e.key === f.ref)?.label ?? '' : '';
  });

  // ── Datatex HS codes ────────────────────────────────────────────────
  //
  // The catalog the Datatex item forms pick HS codes from. Users can't type
  // an HS code into an item any more; a missing one is added here and is
  // then offered in every Datatex form's HS list. One code may carry
  // several descriptions, so the list groups rows by code.
  protected hsRows = signal<ApiDatatexHsCodeItem[]>([]);
  protected hsLoading = signal(false);
  protected hsError = signal<string | null>(null);

  protected hsGroups = computed(() => {
    const q = this.filter().trim().toUpperCase();
    const byCode = new Map<string, ApiDatatexHsCodeItem[]>();
    for (const r of this.hsRows()) {
      const list = byCode.get(r.hsCode) ?? [];
      list.push(r);
      byCode.set(r.hsCode, list);
    }
    return [...byCode.entries()]
      .map(([code, rows]) => ({ code, display: formatHsCode(code), rows }))
      .filter(
        (g) =>
          !q ||
          g.code.toUpperCase().includes(q) ||
          g.display.includes(q) ||
          g.rows.some((r) => (r.hsCodeDescription ?? '').toUpperCase().includes(q)),
      )
      .sort((a, b) => a.code.localeCompare(b.code));
  });

  protected async loadHsCodes(): Promise<void> {
    this.hsLoading.set(true);
    this.hsError.set(null);
    try {
      this.hsRows.set(await this.hsApi.searchDatatex());
    } catch (err) {
      this.hsError.set(err instanceof ApiError ? err.detail?.detail || err.message : 'Could not load HS codes.');
    } finally {
      this.hsLoading.set(false);
    }
  }

  // Add drawer
  protected hsAddOpen = signal(false);
  protected hsDraftCode = signal('');
  protected hsDraftDesc = signal('');
  protected hsSaving = signal(false);
  protected hsAddError = signal<string | null>(null);

  protected hsCodeValid = computed(() => isValidHsCode(this.hsDraftCode()));
  /** Descriptions already on file for the code being typed. */
  protected hsExisting = computed(() =>
    this.hsCodeValid() ? this.hsRows().filter((r) => r.hsCode === this.hsDraftCode()).map((r) => r.hsCodeDescription) : [],
  );
  protected hsDuplicate = computed(() => {
    const d = this.hsDraftDesc().trim().toUpperCase();
    return this.hsExisting().some((e) => (e ?? '').trim().toUpperCase() === d);
  });
  protected hsCanSave = computed(() => this.hsCodeValid() && !this.hsDuplicate() && !this.hsSaving());

  protected openHsAdd(): void {
    this.hsDraftCode.set('');
    this.hsDraftDesc.set('');
    this.hsAddError.set(null);
    this.hsAddOpen.set(true);
  }

  /** Digits only, max 8, dot after the 4th — typed straight into 0000.0000. */
  protected onHsCodeInput(el: HTMLInputElement): void {
    const digits = el.value.replace(/\D/g, '').slice(0, 8);
    const formatted = digits.length > 4 ? `${digits.slice(0, 4)}.${digits.slice(4)}` : digits;
    if (el.value !== formatted) el.value = formatted;
    this.hsDraftCode.set(formatted);
  }

  protected onHsDescInput(el: HTMLInputElement): void {
    const upper = el.value.toUpperCase();
    if (el.value !== upper) {
      const pos = el.selectionStart;
      el.value = upper;
      if (pos != null) el.setSelectionRange(pos, pos);
    }
    this.hsDraftDesc.set(upper);
  }

  protected async saveHsCode(): Promise<void> {
    if (!this.hsCanSave()) return;
    this.hsSaving.set(true);
    this.hsAddError.set(null);
    try {
      const created = await this.hsApi.createDatatex({
        hsCode: this.hsDraftCode(),
        hsCodeDescription: this.hsDraftDesc().trim() || undefined,
        employeeCode: this.perms.username() || 'unknown',
        employeeName: this.perms.fullName() || this.perms.username() || 'Unknown',
      });
      this.hsAddOpen.set(false);
      this.showNotice(`HS code ${formatHsCode(created.hsCode)} added — it is now available in the Datatex item forms.`);
      await this.loadHsCodes();
    } catch (err) {
      this.hsAddError.set(err instanceof ApiError ? err.detail?.detail || err.message : 'Could not add this HS code.');
    } finally {
      this.hsSaving.set(false);
    }
  }

  // ── View / tab switching ────────────────────────────────────────────
  protected setView(v: View): void {
    if (v === this.view() && (v === 'confirmed' || v === 'staging')) return;
    this.resetSearch();
    this.view.set(v);
    if (v === 'hscodes') void this.loadHsCodes();
    if (v === 'mappings') void this.mp.open();
    this.filter.set('');
    this.showAdd.set(false);
    this.approvedVisible.set(this.approvedPageSize());
    this.pendingVisible.set(this.pendingPageSize());
  }

  protected setActive(key: string): void {
    if (key === this.activeKey()) return;
    this.resetSearch();
    if (this.view() === 'confirmed') this.confirmedKey.set(key);
    else this.stagingKey.set(key);
    this.filter.set('');
    this.showAdd.set(false);
    this.addError.set(null);
    this.approvedVisible.set(this.approvedPageSize());
    this.pendingVisible.set(this.pendingPageSize());
  }

  /** Drops the typed search (and any pending request for it) from the
   *  entity being left. */
  private resetSearch(): void {
    clearTimeout(this.searchTimer);
    this.store.forgetSearch(this.activeKey());
  }

  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  protected onFilterInput(value: string): void {
    this.filter.set(value);
    this.approvedVisible.set(this.approvedPageSize());
    this.pendingVisible.set(this.pendingPageSize());
    // The search box asks the API (e.g. /core/lovs?type=SHADE&search=BLUE
    // PRELOVED) rather than only filtering what is already loaded. Held back
    // briefly so it is not one request per keystroke.
    if (this.view() === 'hscodes' || this.view() === 'mappings') return;
    const key = this.activeKey();
    if (!this.store.isServerSearched(key)) return;
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.store.searchEntity(key, value), 400);
  }

  protected onStageFilterChange(stage: string): void {
    this.store.setStageFilter((stage as LovStage) || '');
    void this.store.reloadEntity(this.activeKey());
  }

  // ── Add / Edit flow ──────────────────────────────────────────────────
  protected openAdd(): void {
    if (this.active().addDisabled) return;
    const init: Record<string, unknown> = {};
    for (const f of this.active().fields) init[f.key] = f.type === 'yarnGroups' || f.type === 'formTypes' ? [] : '';
    this.draft.set(init);
    this.editingOid.set(null);
    this.addError.set(null);
    this.showAdd.set(true);
  }

  protected openEdit(row: StagingLovItem): void {
    const init: Record<string, unknown> = {};
    for (const f of this.active().fields) {
      switch (f.key) {
        case 'name': init['name'] = row.name; break;
        case 'lovCode': init['lovCode'] = row.lovCode ?? row.name; break;
        case 'description': init['description'] = row.description ?? ''; break;
        case 'oidParent': init['oidParent'] = row.oidParent ?? ''; break;
        case 'yarnGroupOids': init['yarnGroupOids'] = row.yarnGroupOids ?? []; break;
        case 'formTypes': init['formTypes'] = row.formTypes ?? []; break;
      }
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

  /**
   * Text draft fields, uppercased as they are typed.
   *
   * Master data values are held uppercase, so lowercase input only ever
   * meant a value that came back looking different from what was entered.
   * Doing it on input rather than on save is what makes that visible while
   * there is still a chance to reconsider the wording.
   *
   * The element is written directly, ahead of the value binding, so the
   * caret can be put back — otherwise editing the middle of a word would
   * throw the cursor to the end on every keystroke.
   */
  protected setDraftText(key: string, el: HTMLInputElement): void {
    const upper = el.value.toUpperCase();
    if (el.value !== upper) {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const sameLength = upper.length === el.value.length;
      el.value = upper;
      // A handful of characters grow when uppercased (ß -> SS); there is
      // no honest caret position for those, so it stays at the end.
      if (sameLength && start !== null && end !== null) el.setSelectionRange(start, end);
    }
    this.setDraftValue(key, upper);
  }

  protected toggleYarnGroup(oid: number): void {
    this.draft.update((d) => {
      const cur = (d['yarnGroupOids'] as number[]) ?? [];
      const next = cur.includes(oid) ? cur.filter((x) => x !== oid) : [...cur, oid];
      return { ...d, yarnGroupOids: next };
    });
  }

  protected toggleFormType(code: string): void {
    this.draft.update((d) => {
      const cur = (d['formTypes'] as string[]) ?? [];
      const next = cur.includes(code) ? cur.filter((x) => x !== code) : [...cur, code];
      return { ...d, formTypes: next };
    });
  }

  protected isFormTypeSelected(code: string): boolean {
    return ((this.draft()['formTypes'] as string[]) ?? []).includes(code);
  }

  protected isYarnGroupSelected(oid: number): boolean {
    return ((this.draft()['yarnGroupOids'] as number[]) ?? []).includes(oid);
  }

  protected draftValid = computed(() => {
    const d = this.draft();
    // An exact duplicate of an existing value can't be created again.
    if (this.checking() || this.nameMatches().length) return false;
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
    // Uppercased on input already; repeated here so a path that fills the
    // draft without an input event cannot slip a lowercase value through.
    const name = String(d['name'] ?? '').toUpperCase();
    const employeeCode = this.perms.username() || 'unknown';
    const employeeName = this.perms.fullName() || this.perms.username() || 'Unknown';

    this.addSubmitting.set(true);
    this.addError.set(null);
    try {
      let res: { ok: boolean; error?: string };

      if (entity.contentFiber) {
        const body: ContentFiberBody = { fiberName: name, employeeCode, employeeName };
        res =
          editingOid != null
            ? await this.store.updateFiber(entity, editingOid, body)
            : await this.store.createFiber(entity, body);
      } else if (entity.componentLovType) {
        // Certificate / Brand: identified by a code the user types, with an
        // optional description. Same draft → submit → approve flow as every
        // other staged value, just on its own endpoint.
        const body: ContentComponentLovBody = {
          lovCode: String(d['lovCode'] ?? '').trim().toUpperCase(),
          description: String(d['description'] ?? '').trim().toUpperCase() || undefined,
          employeeCode,
          employeeName,
        };
        res =
          editingOid != null
            ? await this.store.updateComponentLov(entity, editingOid, body)
            : await this.store.createComponentLov(entity, body);
      } else if (entity.uggCode) {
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
          // Additive: only COUNT / COUNTTYPE entities carry a formTypes field.
          formTypes: this.active().fields.some((f) => f.key === 'formTypes')
            ? ((d['formTypes'] as string[]) ?? [])
            : undefined,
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
      // An approved Count / Count Type only reaches the wizard dropdowns and
      // the mapping picker once Oracle's copy is imported into MDM, which a
      // scheduler otherwise does some time later. Import right away.
      if (target.kind === 'approve' && (entity.key === 'count' || entity.key === 'countType') && !this.isDatatex()) {
        await this.importAfterApprove(entity.key, target.row.name);
      }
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
