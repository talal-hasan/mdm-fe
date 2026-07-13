import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiError } from './api-error';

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
  yarnFinish?: string;
  yarnSource?: string;
  countOid?: number;
  countTypeOid?: number;
  processOid?: number;
  colorOid?: number;
  shadeOid?: number;
  sourceInventoryItemOid?: number;
  fibers?: PreviewFiber[];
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

  async preview(body: PreviewRequest): Promise<PreviewResult> {
    let res: ApiPreviewResponse;
    try {
      res = await firstValueFrom(
        this.http.post<ApiPreviewResponse>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/inventory-items/open/preview`,
          body,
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