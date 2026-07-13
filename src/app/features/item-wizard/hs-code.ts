import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { FormSnapshot } from './wizard.types';

export interface HsSuggestResponse {
  hsCode: string | null;
  descriptions: string[];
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
   * PRODUCTION: no dedicated "suggest" endpoint has been provided yet — this
   * stays mocked until one exists. Swap for a real POST /hs-code/suggest call
   * against environment.apiBaseUrl once available.
   */
  async suggest(selections: FormSnapshot): Promise<HsSuggestResponse> {
    await delay();
    void selections;
    return {
      hsCode: '5205.23.00',
      descriptions: [
        'Cotton yarn, single, combed, 192.31 to 232.56 decitex',
        'Cotton yarn, single, combed, not put up for retail sale',
      ],
    };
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

function delay(): Promise<void> {
  return new Promise((r) => setTimeout(r, 250));
}