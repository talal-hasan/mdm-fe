import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SourceContext } from '../../core/auth/source-context';
import { datatexEntity, entityByKey, MASTER_DATA, MdEntity } from './master-data.config';
import { DatatexUggCodeTypes } from './datatex-ugg-code-types';
import { Lov } from '../item-wizard/lov';
import {
  ContentComponentLov,
  ContentComponentLovBody,
  ContentComponentLovs,
  ContentFiber,
  ContentFiberBody,
  ContentFibers,
  ContentLovActionBody,
} from '../item-wizard/content-master';
import {
  ApiError,
  CreateStagingLovBody,
  DatatexCreateStagingLovBody,
  DatatexUpdateStagingLovBody,
  UpdateStagingLovBody,
  LovSegment,
  LovStage,
  StagingLov,
  StagingLovItem,
  WorkflowActionBody,
} from './staging-lov';

export interface LovOption {
  value: string;
  label: string;
  code: string; // used as oidParent when this row is referenced by a child entity
}

export interface YarnGroupOption {
  oid: number;
  name: string;
}

interface ApiLovsEnvelope {
  code: number;
  status: string;
  message: string;
  data: {
    content: { code: string; name: string; isActive: boolean }[];
    last: boolean;
    totalElements: number;
  };
  error: { errorCode: string; detail: string } | null;
}

interface ApiYarnGroupEnvelope {
  code: number;
  status: string;
  data: { content: { code: string; name: string; isActive: boolean }[]; last: boolean };
}

const PAGE_SIZE = 200;

// The Add drawer's duplicate check: page size, and how many pages of matches
// it will read while looking for an exact one.
const LOOKUP_PAGE_SIZE = 200;
const LOOKUP_MAX_PAGES = 10;

export type ListKind = 'approved' | 'pending';

/** Where a server-paged list has got to. */
interface PageInfo {
  total: number;
  nextPage: number;
  pageSize: number;
  search: string;
  hasMore: boolean;
}

/** What already exists for a value being typed into the Add drawer. */
export interface ExistingLookup {
  approved: LovOption[];
  pending: StagingLovItem[];
  total: number;
}

@Injectable({ providedIn: 'root' })
export class MasterDataStore {
  private readonly http = inject(HttpClient);
  private readonly staging = inject(StagingLov);
  private readonly sourceCtx = inject(SourceContext);
  private readonly uggTypes = inject(DatatexUggCodeTypes);
  private readonly lov = inject(Lov);
  private readonly componentLovs = inject(ContentComponentLovs);
  private readonly contentFibers = inject(ContentFibers);

  private get isDatatex(): boolean {
    return this.sourceCtx.active() === 'datatex-apparel';
  }

  private datatexEntities = signal<MdEntity[]>([]);

  readonly entities = computed(() => (this.isDatatex ? this.datatexEntities() : MASTER_DATA));

  private entityFor(key: string): MdEntity | undefined {
    return this.isDatatex ? this.datatexEntities().find((e) => e.key === key) : entityByKey(key);
  }

  readonly segments = signal<LovSegment[]>([]);
  readonly yarnGroups = signal<YarnGroupOption[]>([]);

  // Two parallel sources per entity, shown as two sections on screen:
  //  - approved: live/production values, from /core/lovs (read-only reference)
  //  - pending:  the staging workflow (Draft/InProcess/Rejected/Approved),
  //              from /staging-lovs — this is where create/submit/approve/reject act
  private readonly approvedEntries = signal<Record<string, LovOption[]>>({});
  private readonly pendingEntries = signal<Record<string, StagingLovItem[]>>({});

  // The /core/lovs and staging lists are paged by the server: one request
  // for the first page, then one per "Load more".
  readonly approvedPageSize = signal(50);
  readonly pendingPageSize = signal(50);
  private readonly pages = {
    approved: signal<Record<string, PageInfo | undefined>>({}),
    pending: signal<Record<string, PageInfo | undefined>>({}),
  };
  private readonly loadIds: Record<string, number> = {};
  private readonly busy = signal<Record<string, boolean>>({});

  /** The source whose entity list is ready to have its values loaded. */
  readonly readySource = signal<string | null>(null);

  /** Undefined for a list that is loaded whole (fibers, certificates, brands,
   *  Datatex confirmed values). */
  pageInfo(key: string, kind: ListKind): PageInfo | undefined {
    return this.pages[kind]()[key];
  }

  isLoading(key: string): boolean {
    return !!this.busy()[key];
  }

  readonly loading = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly actionPending = signal<number | null>(null);
  readonly stageFilter = signal<LovStage | ''>('');

  setStageFilter(stage: LovStage | ''): void {
    this.stageFilter.set(stage);
  }

  segmentNoFor(entity: MdEntity): number | undefined {
    if (entity.uggCode) return undefined; // Datatex — no numeric segment concept
    return this.segments().find((s) => s.segmentName === entity.segmentName)?.segmentNo;
  }

  approvedList(key: string): LovOption[] {
    return this.approvedEntries()[key] ?? [];
  }

  pendingList(key: string): StagingLovItem[] {
    return this.pendingEntries()[key] ?? [];
  }

  // Dropdown values for 'ref' fields (a shade's Color). Kept apart from the
  // on-screen list, which only holds the pages the user has asked for.
  private readonly refEntries = signal<Record<string, LovOption[]>>({});

  refOptions(key: string): LovOption[] {
    return this.refEntries()[key] ?? [];
  }

  private async loadRefOptions(key: string): Promise<void> {
    const type = this.entityFor(key)?.lovType;
    if (!type) return;
    try {
      const options = await this.fetchLovBrowse(type);
      this.refEntries.update((m) => ({ ...m, [key]: options }));
    } catch (err) {
      this.loadError.set(this.messageFor(err));
    }
  }

  /** Resolves a ref field's oidParent (a /core/lovs `code`) to a readable label. */
  refLabel(entityKey: string, oidParent: string | null | undefined): string {
    if (!oidParent) return '—';
    const match = this.refOptions(entityKey).find((r) => r.code === String(oidParent));
    return match?.label ?? '—';
  }

  async loadAll(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    this.readySource.set(null);
    const source = this.sourceCtx.active();
    try {
      if (this.isDatatex) {
        // Datatex has no segments/yarn-groups concept — fetch the live UGG
        // code list, build one entity per code, then load each.
        const codes = await this.uggTypes.list();
        this.datatexEntities.set(codes.map((c) => datatexEntity(c.code, c.description)));
      } else {
        const [segments, groups] = await Promise.all([this.staging.listSegments(), this.fetchYarnGroups()]);
        this.segments.set(segments);
        this.yarnGroups.set(groups);
      }
      // Values are not fetched here: the screen loads the list being viewed.
      this.readySource.set(source);
    } catch (err) {
      this.loadError.set(this.messageFor(err));
    } finally {
      this.loading.set(false);
    }
  }

  // What the user typed in the search box, per entity. Sent to the API as
  // `search` for the entities whose lists come from it (see isServerSearched),
  // so a value is found even when it is not in the pages already loaded.
  private readonly searches = signal<Record<string, string>>({});

  /** Whether this entity's lists are searched by the API rather than just
   *  filtered on the page: Oracle /core/lovs and /staging-lovs entities and
   *  Datatex UGG codes. Fibers, certificates and brands come from their own
   *  endpoints and keep the on-page filter. */
  isServerSearched(key: string): boolean {
    const e = this.entityFor(key);
    return !!e && !e.contentFiber && !e.componentLovType && (!!e.uggCode || !!e.lovType);
  }

  /** Drops an entity's search. Its lists are re-fetched when next viewed. */
  forgetSearch(key: string): void {
    this.searches.update((m) => ({ ...m, [key]: '' }));
  }

  /** Re-fetches one entity's lists for the given search text. */
  async searchEntity(key: string, text: string): Promise<void> {
    this.searches.update((m) => ({ ...m, [key]: text.trim() }));
    await this.reloadEntity(key);
  }

  /** Loads an entity's lists from the start: the first page of each
   *  server-paged one, all of the others. */
  async reloadEntity(key: string): Promise<void> {
    const entity = this.entityFor(key);
    if (!entity) return;
    const id = (this.loadIds[key] ?? 0) + 1;
    this.loadIds[key] = id;
    this.busy.update((m) => ({ ...m, [key]: true }));
    try {
      await this.loadLists(entity, id);
    } finally {
      if (this.loadIds[key] === id) this.busy.update((m) => ({ ...m, [key]: false }));
    }
  }

  private async loadLists(entity: MdEntity, id: number): Promise<void> {
    const key = entity.key;
    const search = this.searches()[key] ?? '';
    for (const f of entity.fields) if (f.type === 'ref') void this.loadRefOptions(f.ref!);

    if (entity.uggCode) {
      // Datatex: "confirmed" is the same master-data lookup values shown
      // in the item wizard's form fields (uggCode-scoped, no itemTypeCode
      // filter — every value for this code regardless of item type),
      // rather than the staging workflow table filtered by stage.
      // Loaded whole: its rows repeat per item type, so only the full set
      // gives a true count.
      try {
        const approved = await this.lov.listByUggCode(entity.uggCode, search);
        if (this.loadIds[key] !== id) return;
        this.pages.approved.update((m) => ({ ...m, [key]: undefined }));
        this.approvedEntries.update((m) => ({
          ...m,
          [key]: approved.map((o) => ({ value: o.value, label: o.label, code: o.code ?? o.value })),
        }));
      } catch (err) {
        this.loadError.set(this.messageFor(err));
      }

      await this.loadPage(entity, 'pending', id, 0);
      return;
    }

    if (entity.contentFiber) {
      // Fibers. "Confirmed" is the approved, active list the wizard's
      // Content column offers; "staging" is every stage, drafts included.
      try {
        const approved = await this.contentFibers.list({ isActive: true });
        this.approvedEntries.update((m) => ({
          ...m,
          [key]: approved.map((f) => ({ value: f.fiberName, label: f.fiberName, code: String(f.oid) })),
        }));
      } catch (err) {
        this.loadError.set(this.messageFor(err));
      }

      try {
        const stage = this.stageFilter();
        const pending = await this.contentFibers.list({ includeDrafts: true, ...(stage ? { stage } : {}) });
        this.pendingEntries.update((m) => ({ ...m, [key]: pending.map(fiberToStagingRow) }));
      } catch (err) {
        this.loadError.set(this.messageFor(err));
      }
      return;
    }

    if (entity.componentLovType) {
      // Certificate / Brand. "Confirmed" is the approved, active values the
      // item wizard offers; "staging" is every stage, drafts included.
      try {
        const approved = await this.componentLovs.list(entity.componentLovType, { isActive: true });
        this.approvedEntries.update((m) => ({
          ...m,
          [key]: approved.map((o) => ({ value: o.lovCode, label: o.description || o.lovCode, code: o.lovCode })),
        }));
      } catch (err) {
        this.loadError.set(this.messageFor(err));
      }

      try {
        const stage = this.stageFilter();
        const pending = await this.componentLovs.list(entity.componentLovType, {
          includeDrafts: true,
          ...(stage ? { stage } : {}),
        });
        this.pendingEntries.update((m) => ({ ...m, [key]: pending.map(toStagingRow) }));
      } catch (err) {
        this.loadError.set(this.messageFor(err));
      }
      return;
    }

    await this.loadPage(entity, 'approved', id, 0);
    if (entity.creatable && entity.stagingListType) await this.loadPage(entity, 'pending', id, 0);
  }

  /** "Load more": appends the next page of a server-paged list. */
  async loadMore(key: string, kind: ListKind): Promise<void> {
    const entity = this.entityFor(key);
    const info = this.pageInfo(key, kind);
    if (!entity || !info?.hasMore || this.isLoading(key)) return;
    const id = this.loadIds[key];
    this.busy.update((m) => ({ ...m, [key]: true }));
    try {
      await this.loadPage(entity, kind, id, info.nextPage);
    } finally {
      if (this.loadIds[key] === id) this.busy.update((m) => ({ ...m, [key]: false }));
    }
  }

  /** Fetches one page; page 0 replaces the list, later ones extend it. A
   *  response for a load that has since been restarted is dropped. */
  private async loadPage(entity: MdEntity, kind: ListKind, id: number, page: number): Promise<void> {
    const key = entity.key;
    // Later pages must be cut the same way as the first one was.
    const info = page ? this.pageInfo(key, kind) : undefined;
    const search = info?.search ?? this.searches()[key] ?? '';
    const pageSize =
      info?.pageSize ?? (kind === 'approved' ? this.approvedPageSize() : this.pendingPageSize());
    const remember = (total: number, last: boolean) =>
      this.pages[kind].update((m) => ({
        ...m,
        [key]: { total, nextPage: page + 1, pageSize, search, hasMore: !last },
      }));

    try {
      if (kind === 'approved') {
        const res = await this.fetchLovPage(entity.lovType!, search, page, pageSize);
        if (this.loadIds[key] !== id) return;
        this.approvedEntries.update((m) => ({ ...m, [key]: [...(page ? m[key] ?? [] : []), ...res.items] }));
        remember(res.totalElements, res.last);
      } else {
        const stage = this.stageFilter();
        const res = await this.staging.page(entity.uggCode ?? entity.stagingListType!, {
          ...(stage ? { stage } : {}),
          ...(search ? { search } : {}),
          pageNumber: page,
          pageSize,
        });
        if (this.loadIds[key] !== id) return;
        this.pendingEntries.update((m) => ({ ...m, [key]: [...(page ? m[key] ?? [] : []), ...res.items] }));
        remember(res.total, res.last);
      }
    } catch (err) {
      this.loadError.set(this.messageFor(err));
    }
  }

  /**
   * Asks the server what already matches a value being added, since the list
   * on screen holds only some pages. Covers every stage, whatever the screen's
   * stage filter says.
   */
  async lookup(key: string, text: string): Promise<ExistingLookup> {
    const entity = this.entityFor(key);
    if (!entity) return { approved: [], pending: [], total: 0 };
    const want = text.trim().toUpperCase();
    const is = (v: string | null | undefined) => !!want && (v ?? '').trim().toUpperCase() === want;

    const collect = async <T>(
      fetch: (page: number) => Promise<{ items: T[]; total: number; last: boolean }>,
      exact: (item: T) => boolean,
    ) => {
      const items: T[] = [];
      let total = 0;
      for (let page = 0; page < (want ? LOOKUP_MAX_PAGES : 1); page++) {
        const res = await fetch(page);
        items.push(...res.items);
        total = res.total;
        if (res.last || res.items.some(exact)) break;
      }
      return { items, total };
    };

    const approved = entity.lovType
      ? await collect(
          async (page) => {
            const res = await this.fetchLovPage(entity.lovType!, text.trim(), page, LOOKUP_PAGE_SIZE);
            return { items: res.items, total: res.totalElements, last: res.last };
          },
          (o) => is(o.value),
        )
      : // Datatex confirmed values are all on the page already.
        (() => {
          const items = this.approvedList(key).filter((o) => o.label.toUpperCase().includes(want));
          return { items, total: items.length };
        })();

    const stagingType = entity.uggCode ?? (entity.creatable ? entity.stagingListType : undefined);
    const pending = stagingType
      ? await collect(
          (page) =>
            this.staging.page(stagingType, {
              ...(want ? { search: text.trim() } : {}),
              pageNumber: page,
              pageSize: LOOKUP_PAGE_SIZE,
            }),
          (p) => is(p.name),
        )
      : { items: [], total: 0 };

    return { approved: approved.items, pending: pending.items, total: approved.total + pending.total };
  }

  async create(entity: MdEntity, body: CreateStagingLovBody): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.staging.create(body);
      await this.reloadEntity(entity.key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: this.messageFor(err) };
    }
  }

  async createDatatex(entity: MdEntity, body: DatatexCreateStagingLovBody): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.staging.createDatatex(body);
      await this.reloadEntity(entity.key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: this.messageFor(err) };
    }
  }

  /** Only valid while the target row is DRAFT or REJECT. */
  async update(entity: MdEntity, oid: number, body: UpdateStagingLovBody): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.staging.update(oid, body);
      await this.reloadEntity(entity.key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: this.messageFor(err) };
    }
  }

  async updateDatatex(entity: MdEntity, oid: number, body: DatatexUpdateStagingLovBody): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.staging.updateDatatex(oid, body);
      await this.reloadEntity(entity.key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: this.messageFor(err) };
    }
  }

  async createFiber(entity: MdEntity, body: ContentFiberBody): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.contentFibers.create(body);
      await this.reloadEntity(entity.key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: this.messageFor(err) };
    }
  }

  async updateFiber(entity: MdEntity, oid: number, body: ContentFiberBody): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.contentFibers.update(oid, body);
      await this.reloadEntity(entity.key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: this.messageFor(err) };
    }
  }

  async createComponentLov(entity: MdEntity, body: ContentComponentLovBody): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.componentLovs.create(entity.componentLovType!, body);
      await this.reloadEntity(entity.key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: this.messageFor(err) };
    }
  }

  async updateComponentLov(
    entity: MdEntity,
    oid: number,
    body: ContentComponentLovBody,
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.componentLovs.update(oid, body);
      await this.reloadEntity(entity.key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: this.messageFor(err) };
    }
  }

  async submit(entity: MdEntity, oid: number, body: WorkflowActionBody): Promise<{ ok: boolean; error?: string }> {
    if (entity.contentFiber) {
      return this.runAction(entity, oid, () => this.fiberAction('submit', oid, body));
    }
    if (entity.componentLovType) {
      return this.runAction(entity, oid, () => this.componentAction('submit', oid, body));
    }
    return this.runAction(entity, oid, () => this.staging.submit(oid, body));
  }

  async approve(entity: MdEntity, oid: number, body: WorkflowActionBody): Promise<{ ok: boolean; error?: string }> {
    if (entity.contentFiber) {
      return this.runAction(entity, oid, () => this.fiberAction('approve', oid, body));
    }
    if (entity.componentLovType) {
      return this.runAction(entity, oid, () => this.componentAction('approve', oid, body));
    }
    return this.runAction(entity, oid, () => this.staging.approve(oid, body));
  }

  async reject(entity: MdEntity, oid: number, body: WorkflowActionBody): Promise<{ ok: boolean; error?: string }> {
    if (entity.contentFiber) {
      return this.runAction(entity, oid, () => this.fiberAction('reject', oid, body));
    }
    if (entity.componentLovType) {
      return this.runAction(entity, oid, () => this.componentAction('reject', oid, body));
    }
    return this.runAction(entity, oid, () => this.staging.reject(oid, body));
  }

  private async fiberAction(
    verb: 'submit' | 'approve' | 'reject',
    oid: number,
    body: WorkflowActionBody,
  ): Promise<StagingLovItem> {
    const action: ContentLovActionBody = {
      employeeCode: body.employeeCode,
      employeeName: body.employeeName,
      comments: body.comments,
    };
    return fiberToStagingRow(await this.contentFibers[verb](oid, action));
  }

  // runAction wants a StagingLovItem back, so the component-LOV response is
  // mapped through the same adapter the list uses.
  private async componentAction(
    verb: 'submit' | 'approve' | 'reject',
    oid: number,
    body: WorkflowActionBody,
  ): Promise<StagingLovItem> {
    const action: ContentLovActionBody = {
      employeeCode: body.employeeCode,
      employeeName: body.employeeName,
      comments: body.comments,
    };
    const res = await this.componentLovs[verb](oid, action);
    return toStagingRow(res);
  }

  private async runAction(
    entity: MdEntity,
    oid: number,
    action: () => Promise<StagingLovItem>,
  ): Promise<{ ok: boolean; error?: string }> {
    this.actionPending.set(oid);
    try {
      await action();
      await this.reloadEntity(entity.key);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: this.messageFor(err) };
    } finally {
      this.actionPending.set(null);
    }
  }

  private messageFor(err: unknown): string {
    if (err instanceof ApiError) return err.detail?.detail || err.message;
    return 'Something went wrong. Please try again.';
  }

  // ── /core/lovs browse — approved/production values ─────────────────────
  private async fetchLovBrowse(type: string): Promise<LovOption[]> {
    const out: LovOption[] = [];
    let page = 0;
    while (page < 10) {
      const res = await this.fetchLovPage(type, '', page, PAGE_SIZE);
      out.push(...res.items);
      if (res.last) break;
      page++;
    }
    return out;
  }

  private async fetchLovPage(
    type: string,
    search: string,
    page: number,
    pageSize: number,
  ): Promise<{ items: LovOption[]; last: boolean; totalElements: number }> {
    let res: ApiLovsEnvelope;
    try {
      res = await firstValueFrom(
        this.http.post<ApiLovsEnvelope>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/lovs`,
          null,
          { params: { type, ...(search ? { search } : {}), pageNumber: String(page), pageSize: String(pageSize), isActive: 'true' } },
        ),
      );
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.error) {
        const b = err.error as Partial<ApiLovsEnvelope>;
        throw new ApiError(b.message ?? err.message, b.error ?? null);
      }
      throw err;
    }
    if (res.status !== 'SUCCESS') throw new ApiError(res.message, res.error);

    const content = res.data?.content ?? [];
    return {
      items: content.filter((i) => i.isActive).map((i) => ({ value: i.name, label: i.name, code: i.code })),
      last: !!res.data?.last || content.length === 0,
      totalElements: res.data?.totalElements ?? 0,
    };
  }

  // ── /core/yarn-groups — Process's yarn-group multi-select ─────────────
  private async fetchYarnGroups(): Promise<YarnGroupOption[]> {
    const out: YarnGroupOption[] = [];
    let page = 0;
    while (page < 10) {
      const res = await firstValueFrom(
        this.http.post<ApiYarnGroupEnvelope>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/yarn-groups`,
          null,
          { params: { pageNumber: String(page), pageSize: String(PAGE_SIZE), isActive: 'true' } },
        ),
      );
      const content = res.data?.content ?? [];
      out.push(...content.filter((i) => i.isActive).map((i) => ({ oid: Number(i.code), name: i.name })));
      if (res.data?.last || content.length === 0) break;
      page++;
    }
    return out;
  }
}

/**
 * Adapts a Certificate/Brand row onto the StagingLovItem shape the staging
 * table renders. `name` is the code — the row's identity and the required
 * field on create — while `description` keeps its own column.
 */
function toStagingRow(o: ContentComponentLov): StagingLovItem {
  return {
    oid: o.oid,
    segmentNo: 0,
    segmentName: o.lovType,
    name: o.lovCode,
    lovCode: o.lovCode,
    code: null,
    description: o.description,
    oidParent: null,
    yarnGroupOids: [],
    lovStage: (o.lovStage as StagingLovItem['lovStage']) ?? 'DRAFT',
    reason: null,
    isActive: o.isActive,
    isSync: false,
    requestedByEmployeeCode: o.createdBy,
    requestedByEmployeeName: o.createdBy,
    lastModifiedByEmployeeCode: o.updatedBy,
    lastModifiedByEmployeeName: o.updatedBy,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
}

/** Adapts a fiber row onto the StagingLovItem shape the staging table
 *  renders. A fiber is just a name — no code, no parent, no description. */
function fiberToStagingRow(f: ContentFiber): StagingLovItem {
  return {
    oid: f.oid,
    segmentNo: 0,
    segmentName: 'Fiber',
    name: f.fiberName,
    code: null,
    description: null,
    oidParent: null,
    yarnGroupOids: [],
    lovStage: (f.lovStage as StagingLovItem['lovStage']) ?? 'DRAFT',
    reason: null,
    isActive: f.isActive,
    isSync: false,
    requestedByEmployeeCode: f.createdBy,
    requestedByEmployeeName: f.createdBy,
    lastModifiedByEmployeeCode: f.updatedBy,
    lastModifiedByEmployeeName: f.updatedBy,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
  };
}
