import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiError } from './api-error';
import { ContentComponentSelection } from './content-master';

export interface ApparelSelection {
  uggCode: string;
  lookupOid: number;
}

export interface ApparelComposition {
  compositionOid: number;
  ratio: number;
}

/** One row of a BCP's stored component breakdown (DatatexBcpComponent-
 *  ResponseDto). The text columns are for display; compositionOid is the
 *  row's COMP lookup oid, which is what an item reusing this BCP declares
 *  as its compositions[]. */
export interface ApparelBcpComponent {
  componentSequence: number;
  certificateOriginal: string | null;
  brandOriginal: string | null;
  prefixOriginal: string | null;
  fiberOriginal: string | null;
  postfixOriginal: string | null;
  ratio: number;
  compositionOid?: number | null;
  compositionCode?: string | null;
  compositionDescription?: string | null;
}

// Shared by both /items/preview and /items — same request schema.
export interface ApparelItemRequest {
  itemTypeCode: string;
  companyCode: string;
  erpSource: string;
  yarnSource: string;
  selections: ApparelSelection[];
  // Omitted when the yarn declares no composition rows — an empty array
  // and "none declared" are different statements to the backend.
  compositions?: ApparelComposition[];
  // Structured content, mutually exclusive: bcpOid reuses an existing BCP's
  // stored breakdown, contentComponents supplies a new one for the backend
  // to build a BCP from.
  bcpOid?: number;
  bcpCode?: string;
  contentComponents?: ContentComponentSelection[];
  colorOids: number[];
  primaryUom: string;
  secondaryUom?: string;
  conversionRatio?: number;
  yarnCount?: number;
  noOfPly?: number;
  additionalDescriptionInfoOid?: number;
  hsCodeOid?: number;
  hsCode?: string;
  hsCodeDescription?: string;
  hsCodeInfo?: string;
  // Not asked for on the form — always 1.
  standardProductionBatch: number;
  userName?: string;
}

export interface ApparelPreviewResult {
  itemTypeCode: string;
  description: string;
  itemCode: string | null;
}

/**
 * POST /datatex/yarn/items/colors — attaches one or more colors to an
 * already-created Datatex yarn item without touching anything else about
 * it. colorOids are local Datatex color-master row oids, the same ones a
 * color field's LOV option carries as its `code`.
 *
 * itemColorCode/itemColorCodes -- the same colors' own business codes,
 * e.g. LovOption.meta.lookupCode "918" -- are deliberately left unsent.
 * The endpoint documents them as present "for compatibility with the
 * remote colorsUpdate contract", alongside colorOids, but sending both is
 * what's actually wrong: the backend reads a color named in both places as
 * supplied twice and rejects the whole request with "the same color was
 * supplied more than once". colorOids alone is the correct shape for this
 * call site.
 */
export interface ApparelColorUpdateRequest {
  itemTypeCode: string;
  oid: number;
  colorOids: number[];
  userName?: string;
}

// CreateItemResponse in the core Swagger: success, message, itemCode. The
// index signature stays because the deployed service has been returning the
// wizard's own fields alongside these, and dropping them would silently
// break the success panel.
//
// Worth knowing: create now stores a DRAFT. The remote Datatex record is
// only made on approval, so a successful response here does not mean the
// item exists in Datatex yet.
export interface ApparelCreateResult {
  success?: boolean;
  message?: string;
  itemCode?: string | null;
  itemTypeCode?: string;
  description?: string;
  oid?: number;
  itemStage?: string;
  [key: string]: unknown;
}

interface ApiEnvelope<T> {
  status: string;
  code: number;
  message: string;
  data: T | null;
  error: { errorCode: string; detail: string; fieldErrors?: Record<string, string> } | null;
}

@Injectable({ providedIn: 'root' })
export class ApparelItems {
  private readonly http = inject(HttpClient);

  /** `oidItem` — the item being edited (?oidItem=); left off for a new item. */
  async preview(body: ApparelItemRequest, oidItem?: number | null): Promise<ApparelPreviewResult> {
    return this.post<ApparelPreviewResult>(
      '/mdm/api/v1/core/datatex/yarn/items/preview',
      body,
      oidItem != null ? { oidItem: String(oidItem) } : undefined,
    );
  }

  /**
   * Unlike every other endpoint here, POST /datatex/yarn/items answers with
   * a bare CreateItemResponse ({success, message, itemCode, itemOid,
   * bcpCode}) rather than the ApiResponse envelope — so it carries no
   * `status` field. The shared envelope check read that missing status as a
   * failure and threw with the body's own message, which is why a
   * successful create surfaced as "… created successfully" in the red error
   * banner. Here `success` is the outcome, and only when it is explicitly
   * false is this an error.
   */
  async create(body: ApparelItemRequest): Promise<ApparelCreateResult> {
    let res: ApiEnvelope<ApparelCreateResult> & Partial<ApparelCreateResult>;
    try {
      res = await firstValueFrom(
        this.http.post<ApiEnvelope<ApparelCreateResult> & Partial<ApparelCreateResult>>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/items`,
          body,
        ),
      );
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.error) {
        const b = err.error as Partial<ApiEnvelope<ApparelCreateResult>> & Partial<ApparelCreateResult>;
        throw new ApiError(b.message ?? err.message, b.error ?? null);
      }
      throw err;
    }

    // Enveloped shape (if the service is ever changed to match the others).
    if (typeof res.status === 'string') {
      if (res.status !== 'SUCCESS' || res.data == null) throw new ApiError(res.message ?? '', res.error ?? null);
      return res.data;
    }

    // Bare CreateItemResponse — the documented shape.
    if (res.success === false) throw new ApiError(res.message ?? 'Could not create this item.', null);
    return res as ApparelCreateResult;
  }

  /**
   * PUT /datatex/yarn/items/update?oidItem=… — replaces the editable fields
   * of an item still in DRAFT or REJECT, with the same body create takes.
   * The item keeps its stage: a corrected REJECT item still has to be
   * submitted again from Requested Items.
   */
  async update(oidItem: number, body: ApparelItemRequest): Promise<Record<string, unknown>> {
    let res: ApiEnvelope<Record<string, unknown>>;
    try {
      res = await firstValueFrom(
        this.http.put<ApiEnvelope<Record<string, unknown>>>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/items/update`,
          body,
          { params: { oidItem: String(oidItem) } },
        ),
      );
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.error) {
        const b = err.error as Partial<ApiEnvelope<Record<string, unknown>>>;
        throw new ApiError(b.message ?? err.message, b.error ?? null);
      }
      throw err;
    }
    if (res.status !== 'SUCCESS' || res.data == null) throw new ApiError(res.message, res.error);
    return res.data;
  }

  /**
   * Adds colors to an existing item. Returns the refreshed
   * DatatexYarnItemLookupDto (with the updated colors[]), but callers
   * reload their own item-detail fetch anyway rather than trust this
   * response's shape — see the detail panel.
   */
  async addColors(body: ApparelColorUpdateRequest): Promise<Record<string, unknown>> {
    return this.post<Record<string, unknown>>('/mdm/api/v1/core/datatex/yarn/items/colors', body);
  }

  private async post<T>(path: string, body: unknown, params?: Record<string, string>): Promise<T> {
    let res: ApiEnvelope<T>;
    try {
      res = await firstValueFrom(
        this.http.post<ApiEnvelope<T>>(`${environment.apiBaseUrl}${path}`, body, params ? { params } : {}),
      );
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.error) {
        const b = err.error as Partial<ApiEnvelope<T>>;
        throw new ApiError(b.message ?? err.message, b.error ?? null);
      }
      throw err;
    }
    if (res.status !== 'SUCCESS' || res.data == null) {
      throw new ApiError(res.message, res.error);
    }
    return res.data;
  }
}


/**
 * A BCP's component breakdown, for showing what an existing Blend
 * Composition actually contains before it is reused.
 */
@Injectable({ providedIn: 'root' })
export class ApparelBcps {
  private readonly http = inject(HttpClient);

  /** GET /datatex/yarn/bcps/components?bcpOid=…&bcpCode=… — both are
   *  required by the endpoint. */
  async components(bcpOid: number, bcpCode: string): Promise<ApparelBcpComponent[]> {
    let res: ApiEnvelope<ApparelBcpComponent[]>;
    try {
      res = await firstValueFrom(
        this.http.get<ApiEnvelope<ApparelBcpComponent[]>>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/bcps/components`,
          { params: { bcpOid: String(bcpOid), bcpCode } },
        ),
      );
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.error) {
        const b = err.error as Partial<ApiEnvelope<ApparelBcpComponent[]>>;
        throw new ApiError(b.message ?? err.message, b.error ?? null);
      }
      throw err;
    }
    if (res.status !== 'SUCCESS') throw new ApiError(res.message, res.error);
    return res.data ?? [];
  }
}
