import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiError } from './api-error';

// ── Structured Content Master ────────────────────────────────────────────
// Backs the wizard's Content step. A content master is a stored breakdown
// of up to 5 components (certificate / brand / prefix / fiber / postfix /
// ratio). The wizard either reuses one by oid, or sends a fresh breakdown
// inline as contentComponents[].

/** ContentComponentSelectionDto — the shape both /content-masters and the
 *  inventory-item open/preview endpoints take for one content component. */
export interface ContentComponentSelection {
  certificateOid?: number;
  brandOid?: number;
  prefix?: string;
  fiberOid: number;
  postfix?: string;
  ratio: number; // 0.01 – 100
}

/** ContentMasterComponentDto — one persisted component, carrying both the
 *  oids (to re-populate the editable table) and the original text values
 *  (to display without a second lookup round-trip). */
export interface ContentMasterComponent {
  oid: number;
  componentSequence: number;
  certificateOid: number | null;
  certificateOriginal: string | null;
  brandOid: number | null;
  brandOriginal: string | null;
  prefixOriginal: string | null;
  fiberOid: number | null;
  fiberOriginal: string | null;
  postfixOriginal: string | null;
  ratio: number;
}

export interface ContentMaster {
  oid: string;
  description: string | null;
  canonicalKey: string | null;
  contentStage: string | null;
  isActive: boolean;
  isSync: boolean;
  erpContentLovId: string | null;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  components: ContentMasterComponent[];
}

// ── Content fibers ───────────────────────────────────────────────────────
// The fibre catalog behind the Content column of the wizard's content
// table. ContentFiberDto is the same row /core/fibers serves the wizard,
// plus the workflow stage — this endpoint is the one with a staging flow.

export interface ContentFiber {
  oid: number;
  fiberName: string;
  isActive: boolean;
  lovStage: string;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ContentFiberBody {
  fiberName: string;
  employeeCode?: string;
  employeeName?: string;
  comments?: string;
}

// ── Content component LOVs (Certificate / Brand) ─────────────────────────
export type ContentComponentLovType = 'CERTIFICATE' | 'BRAND';

export interface ContentComponentLov {
  oid: number;
  lovType: string;
  lovCode: string;
  description: string | null;
  lovStage: string;
  isActive: boolean;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ContentComponentLovBody {
  lovType?: ContentComponentLovType;
  lovCode: string;
  description?: string;
  employeeCode?: string;
  employeeName?: string;
  comments?: string;
}

export interface ContentLovActionBody {
  employeeCode: string;
  employeeName: string;
  comments?: string;
}

interface ApiEnvelope<T> {
  code: number;
  status: string;
  message: string;
  data: T;
  error: { errorCode: string; detail: string; fieldErrors?: Record<string, string> } | null;
}

interface ApiPagedData<T> {
  content: T[];
  last: boolean;
  totalElements: number;
  totalPages: number;
}

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

/**
 * Shared envelope handling for both services below, matching every other
 * API wrapper in this feature: a non-SUCCESS body and a non-2xx response
 * both surface as ApiError.
 */
async function unwrap<T>(call: Promise<ApiEnvelope<T>>): Promise<T> {
  let res: ApiEnvelope<T>;
  try {
    res = await call;
  } catch (err) {
    if (err instanceof HttpErrorResponse && err.error) {
      const body = err.error as Partial<ApiEnvelope<T>>;
      throw new ApiError(body.message ?? err.message, body.error ?? null);
    }
    throw err;
  }
  if (res.status !== 'SUCCESS') throw new ApiError(res.message, res.error);
  return res.data;
}

@Injectable({ providedIn: 'root' })
export class ContentMasters {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiBaseUrl}/mdm/api/v1/core/content-masters`;

  /**
   * GET /content-masters — the "use an existing content" dropdown.
   *
   * Pages through the whole catalog rather than taking the first response:
   * the endpoint defaults to 50 per page, so a single call silently capped
   * the dropdown at the first 50 masters. Drafts stay excluded — they are
   * unapproved work-in-progress, not something to build a new item on.
   */
  async search(search?: string): Promise<ContentMaster[]> {
    const out: ContentMaster[] = [];
    let page = 0;
    while (page < MAX_PAGES) {
      const params: Record<string, string> = {
        pageNumber: String(page),
        pageSize: String(PAGE_SIZE),
        includeDrafts: 'false',
      };
      if (search) params['search'] = search;

      const data = await unwrap(
        firstValueFrom(this.http.get<ApiEnvelope<ApiPagedData<ContentMaster>>>(this.base, { params })),
      );
      const content = data?.content ?? [];
      out.push(...content);
      if (!data || data.last || content.length === 0) break;
      page++;
    }
    return out;
  }

  async get(oid: string): Promise<ContentMaster> {
    return unwrap(
      firstValueFrom(
        this.http.get<ApiEnvelope<ContentMaster>>(`${this.base}/${encodeURIComponent(oid)}`, {
          params: { includeDrafts: 'true' },
        }),
      ),
    );
  }

}

/**
 * Certificate and Brand values. Unlike the staging LOVs these are keyed by
 * a `type` query param rather than a segment, and their workflow endpoints
 * take the row oid as a query param too (not a path segment) — which is why
 * they can't ride on StagingLov.
 */
@Injectable({ providedIn: 'root' })
export class ContentComponentLovs {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiBaseUrl}/mdm/api/v1/core/content-component-lovs`;

  /**
   * GET /content-component-lovs?type=… — pages through the full list.
   * `includeDrafts` decides whether this is the live reference list (false:
   * approved values only, what the wizard offers) or the staging worklist
   * (true: every stage, what Master data manages).
   */
  async list(
    type: ContentComponentLovType,
    opts: { search?: string; stage?: string; isActive?: boolean; includeDrafts?: boolean; oidFiber?: number } = {},
  ): Promise<ContentComponentLov[]> {
    const out: ContentComponentLov[] = [];
    let page = 0;
    while (page < MAX_PAGES) {
      const params: Record<string, string> = {
        type,
        pageNumber: String(page),
        pageSize: String(PAGE_SIZE),
        includeDrafts: String(opts.includeDrafts ?? false),
      };
      if (opts.search) params['search'] = opts.search;
      if (opts.stage) params['stage'] = opts.stage;
      if (opts.isActive != null) params['isActive'] = String(opts.isActive);
      // BRAND only — restricts results to workbook-mapped brands for this
      // fiber/content (see fetchComponentLovs' updated swagger doc).
      if (opts.oidFiber != null) params['oidFiber'] = String(opts.oidFiber);

      const data = await unwrap(
        firstValueFrom(
          this.http.get<ApiEnvelope<ApiPagedData<ContentComponentLov>>>(this.base, { params }),
        ),
      );
      const content = data?.content ?? [];
      out.push(...content);
      if (!data || data.last || content.length === 0) break;
      page++;
    }
    return out;
  }

  async create(type: ContentComponentLovType, body: ContentComponentLovBody): Promise<ContentComponentLov> {
    return unwrap(
      firstValueFrom(
        this.http.post<ApiEnvelope<ContentComponentLov>>(
          this.base,
          { lovType: type, ...body },
          { params: { type } },
        ),
      ),
    );
  }

  async update(oid: number, body: ContentComponentLovBody): Promise<ContentComponentLov> {
    return unwrap(
      firstValueFrom(
        this.http.put<ApiEnvelope<ContentComponentLov>>(this.base, body, { params: { oid: String(oid) } }),
      ),
    );
  }

  submit(oid: number, body: ContentLovActionBody): Promise<ContentComponentLov> {
    return this.action('submit', oid, body);
  }

  approve(oid: number, body: ContentLovActionBody): Promise<ContentComponentLov> {
    return this.action('approve', oid, body);
  }

  reject(oid: number, body: ContentLovActionBody): Promise<ContentComponentLov> {
    return this.action('reject', oid, body);
  }

  // Workflow endpoints put the row oid in the query string, not the path.
  private action(
    verb: 'submit' | 'approve' | 'reject',
    oid: number,
    body: ContentLovActionBody,
  ): Promise<ContentComponentLov> {
    return unwrap(
      firstValueFrom(
        this.http.post<ApiEnvelope<ContentComponentLov>>(`${this.base}/${verb}`, body, {
          params: { oid: String(oid) },
        }),
      ),
    );
  }
}


/**
 * Content fibers. Same draft → submit → approve shape as the component
 * LOVs above, but on its own endpoint and — unlike those — with the row oid
 * in the path rather than the query string.
 */
@Injectable({ providedIn: 'root' })
export class ContentFibers {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiBaseUrl}/mdm/api/v1/core/content-master/fibers`;

  /**
   * GET /content-master/fibers — pages through the full list.
   * `includeDrafts` separates the live reference list (false: approved
   * values, what the wizard's Content column offers) from the staging
   * worklist (true: every stage).
   */
  async list(
    opts: { search?: string; stage?: string; isActive?: boolean; includeDrafts?: boolean } = {},
  ): Promise<ContentFiber[]> {
    const out: ContentFiber[] = [];
    let page = 0;
    while (page < MAX_PAGES) {
      const params: Record<string, string> = {
        pageNumber: String(page),
        pageSize: String(PAGE_SIZE),
        includeDrafts: String(opts.includeDrafts ?? false),
      };
      if (opts.search) params['search'] = opts.search;
      if (opts.stage) params['stage'] = opts.stage;
      if (opts.isActive != null) params['isActive'] = String(opts.isActive);

      const data = await unwrap(
        firstValueFrom(this.http.get<ApiEnvelope<ApiPagedData<ContentFiber>>>(this.base, { params })),
      );
      const content = data?.content ?? [];
      out.push(...content);
      if (!data || data.last || content.length === 0) break;
      page++;
    }
    return out;
  }

  async create(body: ContentFiberBody): Promise<ContentFiber> {
    return unwrap(firstValueFrom(this.http.post<ApiEnvelope<ContentFiber>>(this.base, body)));
  }

  async update(oid: number, body: ContentFiberBody): Promise<ContentFiber> {
    return unwrap(firstValueFrom(this.http.put<ApiEnvelope<ContentFiber>>(`${this.base}/${oid}`, body)));
  }

  submit(oid: number, body: ContentLovActionBody): Promise<ContentFiber> {
    return this.action('submit', oid, body);
  }

  approve(oid: number, body: ContentLovActionBody): Promise<ContentFiber> {
    return this.action('approve', oid, body);
  }

  reject(oid: number, body: ContentLovActionBody): Promise<ContentFiber> {
    return this.action('reject', oid, body);
  }

  private action(
    verb: 'submit' | 'approve' | 'reject',
    oid: number,
    body: ContentLovActionBody,
  ): Promise<ContentFiber> {
    return unwrap(
      firstValueFrom(this.http.post<ApiEnvelope<ContentFiber>>(`${this.base}/${oid}/${verb}`, body)),
    );
  }
}
