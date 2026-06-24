import { Injectable } from '@angular/core';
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

@Injectable({ providedIn: 'root' })
export class HsCode {
  /**
   * PRODUCTION:
   *   POST /api/hs-code/suggest        body = current selections  -> HsSuggestResponse
   *   GET  /api/hs-code/list                                      -> HsListResponse
   *   GET  /api/hs-code/{code}/descriptions                       -> HsDescriptionsResponse
   * Swap each mock for firstValueFrom(this.http...) against environment.apiBaseUrl.
   */
  async suggest(selections: FormSnapshot): Promise<HsSuggestResponse> {
    await delay();
    void selections;
    // Dummy: a code with multiple descriptions (multi-select branch).
    return {
      hsCode: '5205.23.00',
      descriptions: [
        'Cotton yarn, single, combed, 192.31 to 232.56 decitex',
        'Cotton yarn, single, combed, not put up for retail sale',
      ],
    };
  }

  async list(): Promise<HsListResponse> {
    await delay();
    return { codes: ['5205.11.00', '5205.23.00', '5402.33.00', '5509.21.00', '5106.10.00'] };
  }

  async descriptions(code: string): Promise<HsDescriptionsResponse> {
    await delay();
    return { descriptions: DESC_MAP[code] ?? [] };
  }
}

function delay(): Promise<void> {
  return new Promise((r) => setTimeout(r, 250));
}

// Dummy descriptions per code: single / multiple / none — to exercise every branch.
const DESC_MAP: Record<string, string[]> = {
  '5205.11.00': ['Cotton yarn, single, uncombed, 714.29 decitex or more'],
  '5205.23.00': [
    'Cotton yarn, single, combed, 192.31 to 232.56 decitex',
    'Cotton yarn, single, combed, not put up for retail sale',
  ],
  '5402.33.00': [
    'Textured yarn of polyesters',
    'Synthetic filament yarn, textured, of polyesters',
    'Polyester textured filament, not for retail',
  ],
  '5509.21.00': ['Yarn of polyester staple fibres, single'],
  '5106.10.00': [], // none -> manual description
};