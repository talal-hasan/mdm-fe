import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ItemDetail } from '../inventory/inventory.types';
import { mapDatatexDetail } from '../inventory/inventory';
import { SourceContext } from '../../core/auth/source-context';
import { AuthService } from '../../core/auth/auth';

// ── Similarity check — separate AI service, its own host/port ────────────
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
  };
}

export interface SimilarityResult {
  success: boolean;
  total_db_records: number;
  ai_top_similarity_matches: SimilarityMatch[];
}

// The threshold the backend uses to decide auto-approve vs. manual review.
// PRODUCTION NOTE: not yet confirmed as configurable server-side — if it
// turns out the real threshold differs or is itself returned by an API,
// this is the one constant to change.
export const SIMILARITY_AUTO_APPROVE_THRESHOLD = 85;

// TEMP: real sample response, used by check() until the live service is
// reachable — see the note on Similarity.check() below.
const HARDCODED_SIMILARITY_RESULT: SimilarityResult = {
  success: true,
  total_db_records: 513,
  ai_top_similarity_matches: [
    {
      item_code: 'YH.130-12-12-13-102.LC',
      description: '30/1 NE CMB RAW WHITE COTTON 100%',
      shade: 'RAW WHITE',
      count: '30/1',
      content: 'COTTON',
      ratio: '100%',
      similarity_score_percent: 82,
      reasoning: "Matches the requested 30/1 count (35% weight) and 100% Cotton content and ratio (45% weight) exactly. The only difference is the shade (Raw White vs. Royal Blue) and the slub profile.",
    },
    {
      item_code: 'YH.130-12-12-13-0102.TP',
      description: '30/1 NE CMB RAW WHITE COTTON 100%',
      shade: 'RAW WHITE',
      count: '30/1',
      content: 'COTTON',
      ratio: '100%',
      similarity_score_percent: 82,
      reasoning: "Matches the requested 30/1 count (35% weight) and 100% Cotton content and ratio (45% weight) exactly. The only difference is the shade (Raw White vs. Royal Blue) and the slub profile.",
    },
    {
      item_code: 'YH.130-12-12-13-0117.LC',
      description: '30/1 NE CMB RAW WHITE CONTAMINATION FREE COTTON 100%',
      shade: 'RAW WHITE',
      count: '30/1',
      content: 'CONTAMINATION FREE COTTON',
      ratio: '100%',
      similarity_score_percent: 80,
      reasoning: "Matches the requested 30/1 count and 100% Cotton ratio. Content is highly compatible as 'Contamination Free Cotton' is a premium variant of 100% Cotton.",
    },
    {
      item_code: 'YH.130-12-12-13-0135.LC',
      description: '30/1 NE CMB RAW WHITE USA CONTAMINATION FREE COTTON 100%',
      shade: 'RAW WHITE',
      count: '30/1',
      content: 'USA CONTAMINATION FREE COTTON',
      ratio: '100%',
      similarity_score_percent: 79,
      reasoning: "Matches the requested 30/1 count and 100% Cotton ratio. Content is highly compatible as 'USA Contamination Free Cotton' is a premium variant of 100% Cotton.",
    },
    {
      item_code: 'YH.130-12-12-13-0136.LC',
      description: '30/1 NE CMB RAW WHITE COTTON ORGANIC OCS 100%',
      shade: 'RAW WHITE',
      count: '30/1',
      content: 'COTTON ORGANIC OCS',
      ratio: '100%',
      similarity_score_percent: 78,
      reasoning: "Matches the requested 30/1 count and 100% Cotton ratio. Content is highly compatible as 'Cotton Organic OCS' is an organic variant of 100% Cotton.",
    },
  ],
};

@Injectable({ providedIn: 'root' })
export class Similarity {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  /**
   * PRODUCTION NOTE: this service returns a plain {success, ...} body, not
   * the {status, code, data, error} envelope the rest of the mdm API uses —
   * it's a separate AI microservice, not proxied through the same gateway.
   */
  // TEMP: the live similarity service isn't reachable yet (see checkLive()
  // below, kept intact for when it's fixed). Hardcoded to the last known-
  // good sample response so the UI/workflow can be tested end-to-end.
  // Swap the body of this method back to `return this.checkLive(body);`
  // once the service is confirmed working.
  async check(body: SimilarityRequestBody): Promise<SimilarityResult> {
    this.logRequestForPostman(body);
    await new Promise((r) => setTimeout(r, 400)); // mimic network latency
    return HARDCODED_SIMILARITY_RESULT;
  }

  /**
   * TEMP DEBUG: prints exactly what checkLive() would send, so the request
   * can be replayed in Postman before the live service is wired back in.
   * Remove once check() is swapped back to calling checkLive() directly.
   */
  private logRequestForPostman(body: SimilarityRequestBody): void {
    const url = `${environment.similarityApiBaseUrl}/similarity`;
    const token = this.auth.getToken();

    console.groupCollapsed('%c[Similarity] request payload (dummy response returned)', 'color:#0af;font-weight:bold');
    console.log('Method:', 'POST');
    console.log('URL:', url);
    console.log('Headers:', {
      'Content-Type': 'application/json',
      Authorization: token ? `Bearer ${token}` : '(no token)',
    });
    console.log('Body (object):', body);
    console.log('Body (JSON):', JSON.stringify(body, null, 2));
    console.groupEnd();
  }

  private async checkLive(body: SimilarityRequestBody): Promise<SimilarityResult> {
    try {
      const res = await firstValueFrom(
        this.http.post<SimilarityResult>(`${environment.similarityApiBaseUrl}/similarity`, body),
      );
      if (!res.success) throw new Error('Similarity check did not succeed.');
      return res;
    } catch (err) {
      if (err instanceof HttpErrorResponse) {
        // status 0 with no server-provided message means the browser never
        // got a real response — almost always a CORS rejection or the
        // service being unreachable, not an application-level error. A real
        // HTTP error (4xx/5xx) means the request *did* reach the server.
        if (err.status === 0) {
          throw new Error(
            `Could not reach the similarity service at ${environment.similarityApiBaseUrl}. ` +
            `This is most likely a CORS issue — the service needs to allow requests from this app's origin — ` +
            `or the service is unreachable from this network.`,
          );
        }
        const serverMessage = (err.error && typeof err.error === 'object' && 'message' in err.error)
          ? String((err.error as { message: unknown }).message)
          : err.message;
        throw new Error(`Similarity service error (${err.status}): ${serverMessage}`);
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
