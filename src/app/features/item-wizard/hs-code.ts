import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiError } from './api-error';
import { CompositionRow, FormSnapshot } from './wizard.types';

export interface HsSuggestResponse {
  hsCode: string | null;
  descriptions: string[];
  reason?: string;
}
export interface HsListResponse {
  codes: string[];
}
export interface HsDescriptionsResponse {
  descriptions: string[];
}

interface ApiHsCodeItem {
  hsCode: string;
  hsCodeDesc: string;
}

interface ApiHsCodeResponse {
  code: number;
  data: {
    content: ApiHsCodeItem[];
    last: boolean;
    totalElements: number;
    totalPages: number;
  };
  status: string;
}

interface ApiHsMatchSelected {
  hsCode: string;
  hsCodeDescp?: string; // yes, both spellings come back from the API — see hsCodeDesc below
  mainHead?: string;
  hscodeType?: string;
  hsCodeDesc?: string;
}

interface ApiHsMatchCandidate {
  ruleOid: number;
  hsCode: string;
  hsCodeDesc: string;
  yarnGroup: string;
  fiberType: string;
  expression: string;
}

interface ApiHsMatchResponse {
  status: string;
  code: number;
  message: string;
  data: {
    selected: ApiHsMatchSelected | null;
    matches: ApiHsMatchCandidate[];
    matched: boolean;
    reason?: string;
  } | null;
  error: { errorCode: string; detail: string; fieldErrors?: Record<string, string> } | null;
}

const MAX_PAGES = 40;
const PAGE_SIZE = 100;

@Injectable({ providedIn: 'root' })
export class HsCode {
  private readonly http = inject(HttpClient);

  // Cached grouped map: hsCode -> unique list of hsCodeDesc values seen for
  // it. The same code legitimately appears multiple times with different
  // descriptions in the source data — grouping here is what makes the
  // existing single/multi/manual description UI branches work correctly
  // against real data with no changes needed to hs-code-field.ts.
  private cache: Map<string, string[]> | null = null;

  /**
   * Evaluates the yarn rule engine (POST /hs-codes/match) against the
   * current form. content/cottonContentRatio are the '/'  and ':' joined
   * summaries the rule engine expects; content1-5/composition1-5 are the
   * same rows broken out individually, per the endpoint's documented
   * "content1 through content5 and composition through composition5"
   * variable convention.
   */
  async suggest(selections: FormSnapshot, itemDescription?: string): Promise<HsSuggestResponse> {
    const rows = (selections['content'] as CompositionRow[] | undefined) ?? [];
    const num = (v: unknown): number | undefined => {
      if (v == null || v === '') return undefined;
      const n = Number(v);
      return Number.isNaN(n) ? undefined : n;
    };
    const str = (v: unknown): string | undefined => (v != null && v !== '' ? String(v) : undefined);

    const body: Record<string, unknown> = {
      yarnGroup: str(selections['group']),
      count: num(selections['count']),
      processingMethod: str(selections['process']),
      content: rows.map((r) => r.label).join('/') || undefined,
      cottonContentRatio: rows.map((r) => String(r.ratio ?? 0)).join(':') || undefined,
      content1: rows[0]?.label,
      content2: rows[1]?.label,
      content3: rows[2]?.label,
      content4: rows[3]?.label,
      content5: rows[4]?.label,
      composition1: rows[0]?.ratio,
      composition2: rows[1]?.ratio,
      composition3: rows[2]?.ratio,
      composition4: rows[3]?.ratio,
      composition5: rows[4]?.ratio,
      itemDescription,
    };

    let res: ApiHsMatchResponse;
    try {
      res = await firstValueFrom(
        this.http.post<ApiHsMatchResponse>(`${environment.apiBaseUrl}/mdm/api/v1/core/hs-codes/match`, body),
      );
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.error) {
        const b = err.error as Partial<ApiHsMatchResponse>;
        throw new ApiError(b.message ?? err.message, b.error ?? null);
      }
      throw err;
    }
    if (res.status !== 'SUCCESS') {
      throw new ApiError(res.message, res.error);
    }

    const selected = res.data?.selected;
    if (!selected?.hsCode) return { hsCode: null, descriptions: [], reason: res.data?.reason };

    const desc = selected.hsCodeDescp || selected.hsCodeDesc;
    return { hsCode: selected.hsCode, descriptions: desc ? [desc] : [] };
  }

  async list(): Promise<HsListResponse> {
    await this.ensureLoaded();
    return { codes: [...this.cache!.keys()].sort() };
  }

  async descriptions(code: string): Promise<HsDescriptionsResponse> {
    await this.ensureLoaded();
    return { descriptions: this.cache!.get(code) ?? [] };
  }

  private async ensureLoaded(): Promise<void> {
    if (this.cache) return;
    const map = new Map<string, string[]>();
    let page = 0;
    while (page < MAX_PAGES) {
      const res = await firstValueFrom(
        this.http.post<ApiHsCodeResponse>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/hs-codes`,
          null,
          { params: { pageNumber: String(page), pageSize: String(PAGE_SIZE) } },
        ),
      );
      const content = res.data?.content ?? [];
      for (const item of content) {
        const list = map.get(item.hsCode) ?? [];
        if (!list.includes(item.hsCodeDesc)) list.push(item.hsCodeDesc);
        map.set(item.hsCode, list);
      }
      if (res.data?.last || content.length === 0) break;
      page++;
    }
    this.cache = map;
  }
}
