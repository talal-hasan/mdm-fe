import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SourceContext } from '../../core/auth/source-context';

export interface ApiErrorDetail {
  errorCode: string;
  detail: string;
  fieldErrors?: Record<string, string>;
}

// Kept local to this feature rather than imported from item-wizard, since
// this feature must stand alone regardless of what's checked out elsewhere.
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly detail: ApiErrorDetail | null,
  ) {
    super(message);
  }
}

export type LovStage = 'DRAFT' | 'INPROCESS' | 'APPROVED' | 'AUTOAPPROVED' | 'REJECT';

export interface LovSegment {
  segmentName: string;
  segmentNo: number;
}

export interface LovHistoryEntry {
  oid: number;
  stagingLovOid: number;
  actionType: 'CREATE' | 'UPDATE' | 'SUBMIT' | 'APPROVE' | 'AUTOAPPROVE' | 'REJECT' | string;
  fromStage: LovStage | null;
  toStage: LovStage;
  lovName: string;
  lovCode: string | null;
  segmentNo: number;
  comments: string | null;
  performedByEmployeeCode: string | null;
  performedByEmployeeName: string | null;
  performedAt: string;
  beforeSnapshot: string | null; // JSON string — parse client-side
  afterSnapshot: string | null;
}

export interface StagingLovItem {
  oid: number;
  segmentNo: number;
  segmentName: string;
  name: string;
  code: string | null; // populated once approved/synced
  description: string | null;
  oidParent: string | null;
  yarnGroupOids: number[];
  formTypes?: string[]; // COUNT / COUNTTYPE only
  lovStage: LovStage;
  reason: string | null; // rejection reason, set when lovStage is REJECT
  isActive: boolean;
  isSync: boolean;
  requestedByEmployeeCode: string | null;
  requestedByEmployeeName: string | null;
  lastModifiedByEmployeeCode: string | null;
  lastModifiedByEmployeeName: string | null;
  createdAt: string | null; // raw ISO — format for display where needed
  updatedAt: string | null;
  // Datatex Apparel only — LovWorkflowDto is a shared response DTO covering
  // both Oracle (segmentNo/segmentName) and Datatex (uggCode/companyCode).
  uggCode?: string;
  companyCode?: string;
  erpSourceName?: string;
  // Content component LOVs (Certificate/Brand) only — those rows are keyed
  // by an explicit code the user types, which `code` above (an Oracle
  // sync artefact) is not. Kept separate so editing a row reloads the
  // right value into the form.
  lovCode?: string;
}

export interface CreateStagingLovBody {
  segmentNo: string;
  name: string;
  description?: string;
  oidParent?: string;
  yarnGroupOids?: (number | string)[];
  /** Form codes (RAW_WHITE, ...). Only used for COUNT and COUNTTYPE staging. */
  formTypes?: string[];
  comments?: string;
  employeeCode: string;
  employeeName: string;
}

/** PUT /staging-lovs/{oid} body — no segmentNo, the entry's segment is
 *  already fixed once created and can't be changed on update. */
export interface UpdateStagingLovBody {
  name: string;
  description?: string;
  oidParent?: string;
  yarnGroupOids?: (number | string)[];
  formTypes?: string[];
  comments?: string;
  employeeCode: string;
  employeeName: string;
}

export interface WorkflowActionBody {
  employeeCode: string;
  employeeName: string;
  comments?: string;
}

// Datatex's LOV model is simpler than Oracle's — no parent-ref, no
// yarn-group links, just a UGG-scoped description (+ optional explicit
// code, defaults to server-generated).
export interface DatatexCreateStagingLovBody {
  uggCode: string;
  description: string;
  code?: string;
  companyCode?: string;
  comments?: string;
  employeeCode: string;
  employeeName: string;
}

export interface DatatexUpdateStagingLovBody {
  description: string;
  code?: string;
  companyCode?: string;
  comments?: string;
  employeeCode: string;
  employeeName: string;
}

interface ApiEnvelope<T> {
  code: number;
  status: string;
  message: string;
  data: T;
  error: ApiErrorDetail | null;
}

interface ApiPagedData<T> {
  content: T[];
  last: boolean;
  totalElements: number;
  totalPages: number;
}

const PAGE_SIZE = 200;
const MAX_PAGES = 20;

@Injectable({ providedIn: 'root' })
export class StagingLov {
  private readonly http = inject(HttpClient);
  private readonly sourceCtx = inject(SourceContext);

  private get isDatatex(): boolean {
    return this.sourceCtx.active() === 'datatex-apparel';
  }

  private get basePath(): string {
    return this.isDatatex ? '/mdm/api/v1/core/datatex/staging-lovs' : '/mdm/api/v1/core/staging-lovs';
  }

  async listSegments(): Promise<LovSegment[]> {
    const res = await this.request<LovSegment[]>('get', '/mdm/api/v1/core/staging-lovs/segments');
    return res ?? [];
  }

  /**
   * GET /core/staging-lovs?segmentNo=&stage=&search=&pageNumber=&pageSize=
   * Despite the param name, `segmentNo` here is the literal type string
   * (COUNT/COUNTTYPE/PROCESS/COLOR/SHADE) — NOT the numeric segment number
   * from /staging-lovs/segments. That numeric value is only used when
   * creating/updating an entry.
   *
   * For Datatex, `typeOrUgg` is the UGG code (e.g. HCL) and the query param
   * is `uggCode` instead — same pagination/stage/search mechanics either way.
   */
  async list(typeOrUgg: string, opts: { stage?: LovStage; search?: string } = {}): Promise<StagingLovItem[]> {
    const out: StagingLovItem[] = [];
    let page = 0;
    while (page < MAX_PAGES) {
      const res = await this.page(typeOrUgg, { ...opts, pageNumber: page, pageSize: PAGE_SIZE });
      out.push(...res.items);
      if (res.last) break;
      page++;
    }
    return out;
  }

  /** One page of list(), with the server's total for the same filters. */
  async page(
    typeOrUgg: string,
    opts: { stage?: LovStage; search?: string; pageNumber: number; pageSize: number },
  ): Promise<{ items: StagingLovItem[]; total: number; last: boolean }> {
    const params: Record<string, string> = {
      [this.isDatatex ? 'uggCode' : 'segmentNo']: typeOrUgg,
      pageNumber: String(opts.pageNumber),
      pageSize: String(opts.pageSize),
    };
    if (opts.stage) params['stage'] = opts.stage;
    if (opts.search) params['search'] = opts.search;

    const res = await this.request<ApiPagedData<StagingLovItem>>('get', this.basePath, undefined, params);
    const content = res?.content ?? [];
    return {
      // Datatex rows may not populate `name` the way Oracle's do — fall
      // back to `description` so callers reading row.name never see blank.
      items: content.map((item) => ({ ...item, name: item.name || item.description || '' })),
      total: res?.totalElements ?? content.length,
      last: !res || res.last || content.length === 0,
    };
  }

  async create(body: CreateStagingLovBody): Promise<StagingLovItem> {
    const res = await this.request<StagingLovItem>('post', '/mdm/api/v1/core/staging-lovs', body);
    if (!res) throw new ApiError('No data returned from create.', null);
    return res;
  }

  /** PUT /core/staging-lovs/{oid} — only valid while the entry is DRAFT or REJECT. */
  async update(oid: number, body: UpdateStagingLovBody): Promise<StagingLovItem> {
    const res = await this.request<StagingLovItem>('put', `/mdm/api/v1/core/staging-lovs/${oid}`, body);
    if (!res) throw new ApiError('No data returned from update.', null);
    return res;
  }

  async createDatatex(body: DatatexCreateStagingLovBody): Promise<StagingLovItem> {
    const res = await this.request<StagingLovItem>('post', '/mdm/api/v1/core/datatex/staging-lovs', body);
    if (!res) throw new ApiError('No data returned from create.', null);
    return { ...res, name: res.name || res.description || '' };
  }

  async updateDatatex(oid: number, body: DatatexUpdateStagingLovBody): Promise<StagingLovItem> {
    const res = await this.request<StagingLovItem>('put', `/mdm/api/v1/core/datatex/staging-lovs/${oid}`, body);
    if (!res) throw new ApiError('No data returned from update.', null);
    return { ...res, name: res.name || res.description || '' };
  }

  async submit(oid: number, body: WorkflowActionBody): Promise<StagingLovItem> {
    const res = await this.request<StagingLovItem>('post', `${this.basePath}/${oid}/submit`, body);
    if (!res) throw new ApiError('No data returned from submit.', null);
    return res;
  }

  async approve(oid: number, body: WorkflowActionBody): Promise<StagingLovItem> {
    const res = await this.request<StagingLovItem>('post', `${this.basePath}/${oid}/approve`, body);
    if (!res) throw new ApiError('No data returned from approve.', null);
    return res;
  }

  async reject(oid: number, body: WorkflowActionBody): Promise<StagingLovItem> {
    const res = await this.request<StagingLovItem>('post', `${this.basePath}/${oid}/reject`, body);
    if (!res) throw new ApiError('No data returned from reject.', null);
    return res;
  }

  /** GET /{base}/{oid}/history — full audit trail for one entry, either source. */
  async history(oid: number): Promise<LovHistoryEntry[]> {
    const res = await this.request<LovHistoryEntry[]>('get', `${this.basePath}/${oid}/history`);
    return res ?? [];
  }

  private async request<T>(
    method: 'get' | 'post' | 'put',
    path: string,
    body?: unknown,
    params?: Record<string, string>,
  ): Promise<T | null> {
    const url = `${environment.apiBaseUrl}${path}`;
    try {
      const res =
        method === 'get'
          ? await firstValueFrom(this.http.get<ApiEnvelope<T>>(url, { params }))
          : method === 'put'
            ? await firstValueFrom(this.http.put<ApiEnvelope<T>>(url, body ?? null, { params }))
            : await firstValueFrom(this.http.post<ApiEnvelope<T>>(url, body ?? null, { params }));

      if (res.status !== 'SUCCESS') {
        throw new ApiError(res.message, res.error);
      }
      return res.data;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof HttpErrorResponse && err.error) {
        const b = err.error as Partial<ApiEnvelope<T>>;
        throw new ApiError(b.message ?? err.message, b.error ?? null);
      }
      throw err;
    }
  }
}
