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
  data: { content: { code: string; name: string; isActive: boolean }[]; last: boolean };
  error: { errorCode: string; detail: string } | null;
}

interface ApiYarnGroupEnvelope {
  code: number;
  status: string;
  data: { content: { code: string; name: string; isActive: boolean }[]; last: boolean };
}

const PAGE_SIZE = 200;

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

  /** Resolves a ref field's oidParent (a /core/lovs `code`) to a readable label. */
  refLabel(entityKey: string, oidParent: string | null | undefined): string {
    if (!oidParent) return '—';
    const match = this.approvedList(entityKey).find((r) => r.code === String(oidParent));
    return match?.label ?? '—';
  }

  async loadAll(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      if (this.isDatatex) {
        // Datatex has no segments/yarn-groups concept — fetch the live UGG
        // code list, build one entity per code, then load each.
        const codes = await this.uggTypes.list();
        const entities = codes.map((c) => datatexEntity(c.code, c.description));
        this.datatexEntities.set(entities);
        await Promise.all(entities.map((e) => this.reloadEntity(e.key)));
      } else {
        const [segments, groups] = await Promise.all([this.staging.listSegments(), this.fetchYarnGroups()]);
        this.segments.set(segments);
        this.yarnGroups.set(groups);
        await Promise.all(MASTER_DATA.map((e) => this.reloadEntity(e.key)));
      }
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

  /** Drops an entity's search, re-fetching its full lists only if one was set. */
  async clearSearch(key: string): Promise<void> {
    if (!this.searches()[key]) return;
    await this.searchEntity(key, '');
  }

  /** Re-fetches one entity's lists for the given search text. */
  async searchEntity(key: string, text: string): Promise<void> {
    this.searches.update((m) => ({ ...m, [key]: text.trim() }));
    await this.reloadEntity(key);
  }

  async reloadEntity(key: string): Promise<void> {
    const entity = this.entityFor(key);
    if (!entity) return;
    const search = this.searches()[key] ?? '';

    if (entity.uggCode) {
      // Datatex: "confirmed" is the same master-data lookup values shown
      // in the item wizard's form fields (uggCode-scoped, no itemTypeCode
      // filter — every value for this code regardless of item type),
      // rather than the staging workflow table filtered by stage.
      try {
        const approved = await this.lov.listByUggCode(entity.uggCode, search);
        this.approvedEntries.update((m) => ({
          ...m,
          [key]: approved.map((o) => ({ value: o.value, label: o.label, code: o.code ?? o.value })),
        }));
      } catch (err) {
        this.loadError.set(this.messageFor(err));
      }

      try {
        const stage = this.stageFilter();
        const pending = await this.staging.list(entity.uggCode, { ...(stage ? { stage } : {}), ...(search ? { search } : {}) });
        this.pendingEntries.update((m) => ({ ...m, [key]: pending }));
      } catch (err) {
        this.loadError.set(this.messageFor(err));
      }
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

    try {
      const approved = await this.fetchLovBrowse(entity.lovType!, search);
      this.approvedEntries.update((m) => ({ ...m, [key]: approved }));
    } catch (err) {
      this.loadError.set(this.messageFor(err));
    }

    if (entity.creatable && entity.stagingListType) {
      try {
        const stage = this.stageFilter();
        const pending = await this.staging.list(entity.stagingListType, { ...(stage ? { stage } : {}), ...(search ? { search } : {}) });
        this.pendingEntries.update((m) => ({ ...m, [key]: pending }));
      } catch (err) {
        this.loadError.set(this.messageFor(err));
      }
    }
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
  private async fetchLovBrowse(type: string, search = ''): Promise<LovOption[]> {
    const out: LovOption[] = [];
    let page = 0;
    while (page < 10) {
      let res: ApiLovsEnvelope;
      try {
        res = await firstValueFrom(
          this.http.post<ApiLovsEnvelope>(
            `${environment.apiBaseUrl}/mdm/api/v1/core/lovs`,
            null,
            { params: { type, ...(search ? { search } : {}), pageNumber: String(page), pageSize: String(PAGE_SIZE), isActive: 'true' } },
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
      out.push(...content.filter((i) => i.isActive).map((i) => ({ value: i.name, label: i.name, code: i.code })));
      if (res.data?.last || content.length === 0) break;
      page++;
    }
    return out;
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
