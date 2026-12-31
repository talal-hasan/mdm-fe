import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiError } from './api-error';
import { ContentComponentSelection } from './content-master';

export interface PreviewFiber {
  fiberOid: number;
  percentage: number; // raw value, e.g. 30 for 30%
}

export interface PreviewComponent {
  inventoryItemOid: number;
  ratio: number; // raw value, e.g. 30 for 30%
  outerYarn: boolean;
}

export interface PreviewRequest {
  formType: string;
  yarnGroupOid?: number; // the picked yarn group's code, as on create
  yarnFinish?: string;
  yarnSource?: string;
  countOid?: number;
  countTypeOid?: number;
  processOid?: number;
  colorOid?: number;
  shadeOid?: number;
  sourceInventoryItemOid?: number;
  fibers?: PreviewFiber[];
  // Structured content — mutually exclusive with contentMasterOid: the oid
  // is sent when the user reused an existing master untouched, the rows
  // when they built or edited a breakdown.
  contentComponents?: ContentComponentSelection[];
  contentMasterOid?: string;
  components?: PreviewComponent[];
  tpi?: string;
  isSpecialItem?: boolean;
}

export interface PreviewResult {
  description: string;
  itemCode: string | null;
}

interface ApiPreviewResponse {
  status: string;
  code: number;
  message: string;
  data: PreviewResult;
  error: { errorCode: string; detail: string; fieldErrors?: Record<string, string> } | null;
}

@Injectable({ providedIn: 'root' })
export class ItemPreview {
  private readonly http = inject(HttpClient);

  /** `oidItem` — the item being edited, sent as ?oidItem= so the preview
   *  is built for that existing item (e.g. it isn't flagged as a duplicate
   *  of itself). Left off for a new item. */
  async preview(body: PreviewRequest, oidItem?: number | null): Promise<PreviewResult> {
    let res: ApiPreviewResponse;
    try {
      res = await firstValueFrom(
        this.http.post<ApiPreviewResponse>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/inventory-items/open/preview`,
          body,
          oidItem != null ? { params: { oidItem: String(oidItem) } } : {},
        ),
      );
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.error) {
        const b = err.error as Partial<ApiPreviewResponse>;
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