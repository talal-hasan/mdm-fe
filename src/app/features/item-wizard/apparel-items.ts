import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiError } from './api-error';

export interface ApparelSelection {
  uggCode: string;
  lookupOid: number;
}

export interface ApparelComposition {
  compositionOid: number;
  ratio: number;
}

// Shared by both /items/preview and /items — same request schema.
export interface ApparelItemRequest {
  itemTypeCode: string;
  companyCode: string;
  yarnSource: string;
  selections: ApparelSelection[];
  compositions: ApparelComposition[];
  colorOids: number[];
  primaryUom: string;
  secondaryUom?: string;
  conversionRatio?: number;
  yarnCount?: number;
  noOfPly?: number;
  hsCodeOid?: number;
  hsCode?: string;
  hsCodeDescription?: string;
  hsCodeInfo?: string;
  userName?: string;
}

export interface ApparelPreviewResult {
  itemTypeCode: string;
  description: string;
  itemCode: string | null;
}

// The create endpoint's success response shape isn't fully documented yet —
// kept loose (known likely fields optional, plus an index signature) rather
// than assume a strict DTO that might not match once confirmed.
export interface ApparelCreateResult {
  itemTypeCode?: string;
  description?: string;
  itemCode?: string | null;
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

  async preview(body: ApparelItemRequest): Promise<ApparelPreviewResult> {
    return this.post<ApparelPreviewResult>('/mdm/api/v1/core/datatex/yarn/items/preview', body);
  }

  async create(body: ApparelItemRequest): Promise<ApparelCreateResult> {
    return this.post<ApparelCreateResult>('/mdm/api/v1/core/datatex/yarn/items', body);
  }

  private async post<T>(path: string, body: ApparelItemRequest): Promise<T> {
    let res: ApiEnvelope<T>;
    try {
      res = await firstValueFrom(this.http.post<ApiEnvelope<T>>(`${environment.apiBaseUrl}${path}`, body));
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
