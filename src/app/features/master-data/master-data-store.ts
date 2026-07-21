import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SourceContext } from '../../core/auth/source-context';
import { datatexEntity, entityByKey, MASTER_DATA, MdEntity } from './master-data.config';
import { DatatexUggCodeTypes } from './datatex-ugg-code-types';
import { Lov } from '../item-wizard/lov';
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

  async reloadEntity(key: string): Promise<void> {
    const entity = this.entityFor(key);
    if (!entity) return;

    if (entity.uggCode) {
      // Datatex: "confirmed" is the same master-data lookup values shown
      // in the item wizard's form fields (uggCode-scoped, no itemTypeCode
      // filter — every value for this code regardless of item type),
      // rather than the staging workflow table filtered by stage.
      try {
        const approved = await this.lov.listByUggCode(entity.uggCode);
        this.approvedEntries.update((m) => ({
          ...m,
          [key]: approved.map((o) => ({ value: o.value, label: o.label, code: o.code ?? o.value })),
        }));
      } catch (err) {
        this.loadError.set(this.messageFor(err));
      }

      try {
        const stage = this.stageFilter();
        const pending = await this.staging.list(entity.uggCode, stage ? { stage } : {});
        this.pendingEntries.update((m) => ({ ...m, [key]: pending }));
      } catch (err) {
        this.loadError.set(this.messageFor(err));
      }
      return;
    }

    try {
      const approved = await this.fetchLovBrowse(entity.lovType!);
      this.approvedEntries.update((m) => ({ ...m, [key]: approved }));
    } catch (err) {
      this.loadError.set(this.messageFor(err));
    }

    if (entity.creatable && entity.stagingListType) {
      try {
        const stage = this.stageFilter();
        const pending = await this.staging.list(entity.stagingListType, stage ? { stage } : {});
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

  async submit(entity: MdEntity, oid: number, body: WorkflowActionBody): Promise<{ ok: boolean; error?: string }> {
    return this.runAction(entity, oid, () => this.staging.submit(oid, body));
  }

  async approve(entity: MdEntity, oid: number, body: WorkflowActionBody): Promise<{ ok: boolean; error?: string }> {
    return this.runAction(entity, oid, () => this.staging.approve(oid, body));
  }

  async reject(entity: MdEntity, oid: number, body: WorkflowActionBody): Promise<{ ok: boolean; error?: string }> {
    return this.runAction(entity, oid, () => this.staging.reject(oid, body));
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
      let res: ApiLovsEnvelope;
      try {
        res = await firstValueFrom(
          this.http.post<ApiLovsEnvelope>(
            `${environment.apiBaseUrl}/mdm/api/v1/core/lovs`,
            null,
            { params: { type, pageNumber: String(page), pageSize: String(PAGE_SIZE), isActive: 'true' } },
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
