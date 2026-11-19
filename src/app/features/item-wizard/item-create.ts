import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PreviewComponent, PreviewFiber } from './item-preview';
import { ApiError } from './api-error';
import { ContentComponentSelection } from './content-master';

export interface CreateItemRequest {
  formType: string;
  sourceInventoryItemOid?: number;
  yarnGroupOid?: number;
  yarnFinish?: string;
  processOid?: number;
  countOid?: number;
  countTypeOid?: number;
  // Yarn (RAW_WHITE) only -- the trailing ply digit off the selected Count
  // value ("10/1" -> SINGLE, "10/2" -> DOUBLE). See parseFilament.
  filament?: string;
  colorOid?: number;
  shadeOid?: number;
  uom?: string;
  yarnSource?: string;
  buyerOid?: number;
  organizationOids?: number[];
  fibers?: PreviewFiber[];
  // Structured content — see PreviewRequest for why only one of these two
  // is ever populated.
  contentComponents?: ContentComponentSelection[];
  contentMasterOid?: string;
  shadeTag?: string;
  specialTreatment?: string;
  strength?: string;
  nature?: string;
  claim?: string;
  tpi?: string;
  hsCode?: string;
  hsCodeDesc?: string;
  recipeSeries?: string;
  contentRecipeSeries?: number;
  oidContentRecipeType?: number;
  recipeSeriesTempOid?: number;
  isTraceable?: boolean;
  isSpecialItem?: boolean;
  components?: PreviewComponent[];
  employeeCode?: string;
  employeeName?: string;
  comments?: string;
  // STOPGAP (Apparel): the real Apparel create DTO doesn't exist yet, so
  // Apparel submits reuse this same shape/endpoint. Fields that map 1:1
  // (organizationOids, fibers, hsCode/hsCodeDesc, uom, employeeCode/Name)
  // are set normally above; everything UGG-keyed (attributes) and the
  // Specialized/Additional Info values that have no equivalent field here
  // ride along in this bag instead. Replace with a proper typed DTO once
  // the Apparel create endpoint is confirmed.
  segment?: string;
  itemTypeCode?: string;
  uomSecondary?: string;
  attributes?: Record<string, unknown>;
}

export interface SimilarityMatch {
  oid: number;
  itemCode: string;
  description: string;
  similarityPercentage: number;
  reason: string;
}

export interface CreateItemResult {
  oid: number;
  itemCode: string | null;
  itemType: string;
  itemStage: string;
  description: string;
  autoApproved: boolean;
  routedToApproval: boolean;
  sentToErp: boolean;
  similarityThreshold: number;
  topSimilarityPercentage: number;
  similarityMatches: SimilarityMatch[];
  workflowDecision: string | null;
  workflowReason: string | null;
}

interface ApiCreateResponse {
  status: string;
  code: number;
  message: string;
  data: CreateItemResult;
  error: { errorCode: string; detail: string; fieldErrors?: Record<string, string> } | null;
}

@Injectable({ providedIn: 'root' })
export class ItemCreate {
  private readonly http = inject(HttpClient);

  /**
   * Creates the inventory item draft, runs it through the AI similarity
   * check, and either auto-approves + syncs to ERP or routes it to the
   * approval queue — all server-side in one transaction. Throws with the
   * response body attached on validation errors (status !== SUCCESS).
   */
  async create(body: CreateItemRequest): Promise<CreateItemResult> {
    let res: ApiCreateResponse;
    try {
      res = await firstValueFrom(
        this.http.post<ApiCreateResponse>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/inventory-items/open`,
          body,
        ),
      );
    } catch (err) {
      // Non-2xx (e.g. 400/500) — Angular throws HttpErrorResponse instead of
      // resolving, so the structured API error body lives on err.error rather
      // than reaching the status !== 'SUCCESS' check below.
      if (err instanceof HttpErrorResponse && err.error) {
        const body = err.error as Partial<ApiCreateResponse>;
        throw new ApiError(body.message ?? err.message, body.error ?? null);
      }
      throw err;
    }
    if (res.status !== 'SUCCESS') {
      throw new ApiError(res.message, res.error);
    }
    return res.data;
  }

  /**
   * PUT /inventory-items/update?oidItem=… — replaces the editable fields of
   * an existing Oracle item in DRAFT or REJECT, taking the same body as
   * create (InventoryItemOpenRequest). Unlike create it opens no new item
   * and runs no similarity check: the item keeps its stage, so a corrected
   * REJECT item still has to be submitted again from Requested Items.
   */
  async update(oidItem: number, body: CreateItemRequest): Promise<CreateItemResult> {
    let res: ApiCreateResponse;
    try {
      res = await firstValueFrom(
        this.http.put<ApiCreateResponse>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/inventory-items/update`,
          body,
          { params: { oidItem: String(oidItem) } },
        ),
      );
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.error) {
        const b = err.error as Partial<ApiCreateResponse>;
        throw new ApiError(b.message ?? err.message, b.error ?? null);
      }
      throw err;
    }
    if (res.status !== 'SUCCESS') {
      throw new ApiError(res.message, res.error);
    }
    return res.data;
  }
}
