import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiError } from './api-error';
import { HsYarnInput } from './hs-input';
import { CompositionRow, FormSnapshot, toCompositionRows } from './wizard.types';

export interface HsSuggestResponse {
  hsCode: string | null;
  descriptions: string[];
  reason?: string;
  // Candidates the rule engine considered, already scoped by yarnGroup/
  // count/processingMethod/content — used as the browse fallback so an
  // unmatched item still only shows HS codes relevant to its attributes,
  // instead of falling through to the full unscoped /core/hs-codes list.
  matches: { hsCode: string; hsCodeDesc: string }[];
}
export interface HsListResponse {
  codes: string[];
}
export interface HsDescriptionsResponse {
  descriptions: string[];
}

interface ApiHsCodeItem {
  hsCode: string;
  // Both spellings ship in HsCodeLookupDto — hsCodeDescp is the documented
  // description, hsCodeDesc an alias. Read whichever is populated, same as
  // suggest() already does for the rule engine's `selected` row.
  hsCodeDescp?: string;
  hsCodeDesc?: string;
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

export interface ApiDatatexHsCodeItem {
  oid: number;
  hsCode: string;
  hsCodeDescription: string;
  itemTypeCode: string | null;
  hsCodeInfo?: string | null;
  createdBy?: string | null;
  createdAtDisplay?: string | null;
}

interface ApiDatatexHsCodeOne {
  status: string;
  code: number;
  message: string;
  data: ApiDatatexHsCodeItem | null;
  error: { errorCode: string; detail: string; fieldErrors?: Record<string, string> } | null;
}

interface ApiDatatexHsCodeResponse {
  code: number;
  data: {
    content: ApiDatatexHsCodeItem[];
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
    // Every HS code the match produced, one row per code+description pair —
    // a code can appear on several rows, one per description it allows.
    hsCodes?: ApiHsMatchSelected[];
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
   * current form.
   *
   * Six fields only, now — the endpoint derives the chief content, the
   * cotton ratio band, numeric count, ply, filament and fibre-content
   * index itself server-side from these. content1-5/composition1-5,
   * formulaBasedContent, filament, fiberContentIndex and
   * cottonContentRatio used to be sent broken out individually; all of
   * that is gone from the request now, replaced by content/composition as
   * plain summary strings and count/group/processingMethod passed through
   * raw.
   *
   * `resolved` carries the same variables rebuilt from the item's
   * components for the forms that do not ask for them directly (see
   * resolveHsInput). Passing it is what stops Dyed, Twisting and Covering
   * sending a body with nothing in it but itemDescription. Omitting it
   * falls back to reading the form snapshot alone.
   */
  async suggest(
    selections: FormSnapshot,
    itemDescription?: string,
    resolved?: HsYarnInput,
  ): Promise<HsSuggestResponse> {
    const rawRows = resolved?.rows?.length
      ? resolved.rows
      : toCompositionRows(selections['content']);
    // Sort by descending ratio (majority fibre first), label as tiebreak —
    // this is the order both content and composition are joined in, so the
    // two strings line up fibre-for-fibre.
    const rows = [...rawRows].sort((a, b) => (b.ratio || 0) - (a.ratio || 0) || a.label.localeCompare(b.label));
    const str = (v: unknown): string | undefined => (v != null && v !== '' ? String(v) : undefined);

    const body: Record<string, unknown> = {
      yarnGroup: resolved?.yarnGroup ?? str(selections['group']),
      // The raw ply expression as selected ("20/1", "148/36/1") — the
      // endpoint now parses its own leading count, ply and filament out of
      // this rather than taking pre-split numbers.
      count: resolved?.count ?? str(selections['count']),
      processingMethod: resolved?.processingMethod ?? str(selections['process']),
      content: rows.map((r) => r.label).join('/') || undefined,
      composition: compositionString(rows),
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

    // hsCodes is the full answer: every possible code, each with every
    // description it may take. Grouped by code here, so a code's options
    // come from all of its rows rather than the single `selected` row.
    const descOf = (r: ApiHsMatchSelected) => (r.hsCodeDescp || r.hsCodeDesc || '').trim();
    const byCode = new Map<string, string[]>();
    for (const r of res.data?.hsCodes ?? []) {
      if (!r?.hsCode) continue;
      const list = byCode.get(r.hsCode) ?? [];
      const d = descOf(r);
      if (d && !list.includes(d)) list.push(d);
      byCode.set(r.hsCode, list);
    }

    const selected = res.data?.selected;
    // The code to set: the engine's own pick, or the only code there is.
    // Several codes with no pick is left for the user (see `matches`).
    const code = selected?.hsCode || (byCode.size === 1 ? [...byCode.keys()][0] : null);

    // Candidates for the browse fallback: the hsCodes rows first (they carry
    // every description), then the rule matches.
    const matches = [
      ...[...byCode].flatMap(([c, descs]) => descs.map((d) => ({ hsCode: c, hsCodeDesc: d }))),
      ...(res.data?.matches ?? []).map((m) => ({ hsCode: m.hsCode, hsCodeDesc: m.hsCodeDesc })),
    ];

    if (!code) {
      return {
        hsCode: null,
        descriptions: [],
        reason: byCode.size > 1 ? 'Several HS codes match this item' : res.data?.reason,
        matches,
      };
    }

    const descriptions = [...(byCode.get(code) ?? [])];
    const selectedDesc = selected?.hsCode === code ? descOf(selected) : '';
    if (selectedDesc && !descriptions.includes(selectedDesc)) descriptions.unshift(selectedDesc);
    return { hsCode: code, descriptions, matches };
  }

  /** Drops the cached /core/hs-codes list so the next read refetches it —
   *  the HS field's "Refresh codes". Datatex rows aren't cached. */
  clearCache(): void {
    this.cache = null;
  }

  async list(): Promise<HsListResponse> {
    await this.ensureLoaded();
    return { codes: [...this.cache!.keys()].sort() };
  }

  // Datatex/Apparel-specific HS code source — /core/hs-codes (used by list()
  // above) was previously being reused for Apparel too, but that's the
  // Oracle-side master list. This is the actual intended source: locally
  // synced Datatex yarn HS-code rows, restricted server-side to erpSource
  // datatex-apparel and scoped by itemTypeCode (DSY/FIL/MLY/RSY/SPX).
  // The endpoint now returns the catalog globally — itemTypeCode is
  // accepted for compatibility but no longer narrows anything — so it is
  // optional here and Master Data omits it.
  async searchDatatex(itemTypeCode?: string): Promise<ApiDatatexHsCodeItem[]> {
    const all: ApiDatatexHsCodeItem[] = [];
    let page = 0;
    while (page < MAX_PAGES) {
      const res = await firstValueFrom(
        this.http.post<ApiDatatexHsCodeResponse>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/hs-codes/search`,
          {
            ...(itemTypeCode ? { itemTypeCode } : {}),
            sortBy: 'hsCode',
            sortDirection: 'asc',
            pageNumber: page,
            pageSize: PAGE_SIZE,
          },
        ),
      );
      const content = res.data?.content ?? [];
      all.push(...content);
      if (res.data?.last || content.length === 0) break;
      page++;
    }
    return all;
  }

  /**
   * POST /datatex/yarn/hs-codes — adds an HS code (0000.0000) with an
   * optional description to the Datatex catalog. Generic: usable on every
   * Datatex item type. No approval step — it is in the list at once. The
   * same code may be added again with a different description.
   */
  async createDatatex(body: {
    hsCode: string;
    hsCodeDescription?: string;
    employeeCode: string;
    employeeName: string;
  }): Promise<ApiDatatexHsCodeItem> {
    let res: ApiDatatexHsCodeOne;
    try {
      res = await firstValueFrom(
        this.http.post<ApiDatatexHsCodeOne>(`${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/hs-codes`, body),
      );
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.error) {
        const b = err.error as Partial<ApiDatatexHsCodeOne>;
        throw new ApiError(b.message ?? err.message, b.error ?? null);
      }
      throw err;
    }
    if (res.status !== 'SUCCESS' || res.data == null) throw new ApiError(res.message, res.error);
    return res.data;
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
        const desc = item.hsCodeDescp || item.hsCodeDesc;
        if (!desc) continue;
        const list = map.get(item.hsCode) ?? [];
        if (!list.includes(desc)) list.push(desc);
        map.set(item.hsCode, list);
      }
      if (res.data?.last || content.length === 0) break;
      page++;
    }
    this.cache = map;
  }
}

/**
 * The composition summary string, in the same fibre order as `content`.
 *
 * A single fibre is the whole item, so it reads as a plain percentage
 * ("100%") rather than a ratio — there is nothing to ratio it against. Two
 * or more fibres read as a colon-joined ratio list with no percent sign
 * ("70:30"), lining up positionally with content's '/'-joined names. The
 * cotton ratio band, and every other threshold the old cottonContentRatio
 * field used to carry, is now derived by the endpoint itself from this
 * plus content — sending a pre-computed threshold is no longer part of the
 * contract.
 */
function compositionString(rows: CompositionRow[]): string | undefined {
  if (!rows.length) return undefined;
  if (rows.length === 1) return `${rows[0].ratio ?? 0}%`;
  return rows.map((r) => String(r.ratio ?? 0)).join(':');
}
