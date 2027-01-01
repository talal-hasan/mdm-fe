import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ItemDetail } from '../inventory/inventory.types';
import { mapDatatexDetail } from '../inventory/inventory';
import { SourceContext } from '../../core/auth/source-context';

// ── Similarity check — separate AI service, reached same-origin at /sim ──
export interface SimilarityMatch {
  item_code: string;
  description: string;
  shade: string;
  count: string;
  content: string;
  ratio: string;
  similarity_score_percent: number;
  reasoning: string;
}

export interface SimilarityRequestBody {
  item_code: string;
  description: string;
  shade: string;
  count: string;
  content: string;
  ratio: string;
  attributes: {
    color?: string;
    finish?: string;
    group?: string;
    process?: string;
    countType?: string;
    shadeTag?: string;
  };
}

export interface SimilarityResult {
  /** Null when the service doesn't say how many items it compared against. */
  total_db_records: number | null;
  ai_top_similarity_matches: SimilarityMatch[];
}

/** The service answers with either this wrapper or the bare list of matches. */
type SimilarityResponse =
  | SimilarityMatch[]
  | {
      success?: boolean;
      total_db_records?: number;
      ai_top_similarity_matches?: SimilarityMatch[];
    };

/** Brings both response shapes to one, best match first. */
function toSimilarityResult(res: SimilarityResponse | null): SimilarityResult {
  const wrapper = Array.isArray(res) ? null : res;
  const matches = Array.isArray(res) ? res : res?.ai_top_similarity_matches;
  if (wrapper?.success === false || !Array.isArray(matches)) {
    throw new Error('Similarity check did not succeed.');
  }
  return {
    total_db_records: wrapper?.total_db_records ?? null,
    ai_top_similarity_matches: [...matches].sort(
      (a, b) => b.similarity_score_percent - a.similarity_score_percent,
    ),
  };
}

// The threshold the backend uses to decide auto-approve vs. manual review.
// PRODUCTION NOTE: not yet confirmed as configurable server-side — if it
// turns out the real threshold differs or is itself returned by an API,
// this is the one constant to change.
export const SIMILARITY_AUTO_APPROVE_THRESHOLD = 95;

@Injectable({ providedIn: 'root' })
export class Similarity {
  private readonly http = inject(HttpClient);

  /**
   * Calls the AI similarity service (POST {similarityApiBaseUrl}/similarity,
   * same-origin at /sim — see proxy.conf.json / nginx.conf.template).
   *
   * It returns a plain body (see SimilarityResponse), not the {status, code,
   * data, error} envelope the rest of the mdm API uses, takes no token, and can
   * take over a minute because it asks an LLM to rank the candidates.
   */
  async check(body: SimilarityRequestBody): Promise<SimilarityResult> {
    return this.checkLive(body);
  }

  private async checkLive(body: SimilarityRequestBody): Promise<SimilarityResult> {
    try {
      const res = await firstValueFrom(
        this.http.post<SimilarityResponse>(`${environment.similarityApiBaseUrl}/similarity`, body),
      );
      return toSimilarityResult(res);
    } catch (err) {
      if (err instanceof HttpErrorResponse) {
        // status 0 means the browser never got a response: the service (or
        // this app's /sim proxy to it) is unreachable or timed out.
        if (err.status === 0) {
          throw new Error(
            'Could not reach the similarity service. Check that it is running and reachable from this app, then try again.',
          );
        }
        // FastAPI reports errors as {"detail": "..."}; other services use {message}.
        const body = err.error && typeof err.error === 'object' ? (err.error as Record<string, unknown>) : null;
        const serverMessage = body?.['detail'] ?? body?.['message'];
        const text = serverMessage != null ? String(serverMessage) : err.message;
        throw new Error(`Similarity service error (${err.status}): ${text}`);
      }
      throw err;
    }
  }

  /** Builds the similarity request body from an item detail's metadata —
   *  same field names the wizard's live-preview already relies on. */
  buildRequestFrom(detail: ItemDetail): SimilarityRequestBody {
    const m = detail.metadata ?? {};
    const str = (v: unknown): string => (v == null ? '' : String(v));
    return {
      item_code: detail.itemCode,
      description: detail.description,
      shade: str(m['shade']),
      count: str(m['count']),
      content: str(m['content']),
      ratio: str(m['ratio']),
      attributes: {
        color: str(m['color']) || undefined,
        finish: str(m['finish']) || undefined,
        group: str(m['group']) || undefined,
        process: str(m['process']) || undefined,
        countType: str(m['countType']) || undefined,
        shadeTag: str(m['shadeTag']) || undefined,
      },
    };
  }
}

// ── Approve / reject a requested item ─────────────────────────────────────
export interface WorkflowActionBody {
  employeeCode: string;
  employeeName: string;
  comments?: string;
}

interface ApiErrorDetail {
  errorCode: string;
  detail: string;
  fieldErrors?: Record<string, string>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly detail: ApiErrorDetail | null,
  ) {
    super(message);
  }
}

interface ApiEnvelope<T> {
  code: number;
  status: string;
  message: string;
  data: T;
  error: ApiErrorDetail | null;
}

export interface HistoryEntry {
  oid: number;
  oidInventoryItem: number;
  itemCode: string;
  actionType: string;
  fromStage: string | null;
  toStage: string;
  similarityPercentage: number | null;
  decisionThreshold: number | null;
  comments: string | null;
  beforeSnapshot: string | null;
  afterSnapshot: string | null;
  employeeCode: string | null;
  employeeName: string | null;
  ipAddress: string | null;
  performedAt: string;
}

@Injectable({ providedIn: 'root' })
export class InventoryApproval {
  private readonly http = inject(HttpClient);
  private readonly sourceCtx = inject(SourceContext);

  private get isDatatex(): boolean {
    return this.sourceCtx.active() === 'datatex-apparel';
  }

  private get basePath(): string {
    return this.isDatatex ? '/mdm/api/v1/core/datatex/yarn/items' : '/mdm/api/v1/core/inventory-items';
  }

  /**
   * PRODUCTION NOTE: response shape for approve/reject wasn't confirmed at
   * the time this was wired — the swagger only showed the request side.
   * Assumed the same {status, data: ItemDetail, error} envelope every other
   * mdm endpoint uses, since the description says it "returns the detail of
   * the item just like the inventory list." Adjust the ApiEnvelope<ItemDetail>
   * typing here if the real shape differs.
   *
   * Datatex's response is a DatatexYarnItemLookupDto, not ItemDetail
   * directly — mapDatatexDetail() normalizes it onto the same shape Oracle
   * returns, same as list()/getDetailByOid() already do in inventory.ts.
   */
  async submit(oid: number, body: WorkflowActionBody): Promise<ItemDetail> {
    return this.request(`${this.basePath}/${oid}/submit`, body);
  }

  async approve(oid: number, body: WorkflowActionBody): Promise<ItemDetail> {
    return this.request(`${this.basePath}/${oid}/approve`, body);
  }

  async reject(oid: number, body: WorkflowActionBody): Promise<ItemDetail> {
    return this.request(`${this.basePath}/${oid}/reject`, body);
  }

  /**
   * Both item sources have a transaction history now —
   * GET /inventory-items/{oid}/history (Oracle) and
   * GET /datatex/yarn/items/{oid}/history (Datatex), same
   * InventoryItemHistoryDto either way.
   */
  get hasHistory(): boolean {
    return true;
  }

  async history(oid: number): Promise<HistoryEntry[]> {
    const res = await firstValueFrom(
      this.http.get<ApiEnvelope<HistoryEntry[]>>(`${environment.apiBaseUrl}${this.basePath}/${oid}/history`),
    );
    if (res.status !== 'SUCCESS') throw new ApiError(res.message, res.error);
    return res.data ?? [];
  }

  private async request(path: string, body: WorkflowActionBody): Promise<ItemDetail> {
    try {
      const res = await firstValueFrom(
        this.http.post<ApiEnvelope<Record<string, unknown>>>(`${environment.apiBaseUrl}${path}`, body),
      );
      if (res.status !== 'SUCCESS') throw new ApiError(res.message, res.error);
      return this.isDatatex ? mapDatatexDetail(res.data) : (res.data as unknown as ItemDetail);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof HttpErrorResponse && err.error) {
        const b = err.error as Partial<ApiEnvelope<Record<string, unknown>>>;
        throw new ApiError(b.message ?? err.message, b.error ?? null);
      }
      throw err;
    }
  }
}
