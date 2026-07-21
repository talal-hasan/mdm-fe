import { HttpClient } from '@angular/common/http';
import { Injectable, Signal, inject, resource } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { APPAREL_ATTRIBUTE_UGG_KEYS, LovOption } from './wizard.types';

// store.lovParams() returns a fresh object literal on every call, even when
// its actual contents haven't changed (it's derived from store.effective(),
// which changes on every keystroke anywhere in the form). Without a value
// based equality check, computed()'s default Object.is comparison treats
// every recompute as "changed" and resource() re-fires its loader on every
// unrelated field edit — causing constant refetch races where a just-picked
// value in field A gets stomped by a stale in-flight response, or flickers
// blank until the next fetch resolves. Used as the `equal` option on the
// params computed in both dynamic-field.ts and composition-field.ts.
export function paramsEqual(
  a: Record<string, string> | undefined,
  b: Record<string, string> | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => a[k] === b[k]);
}

// LOV types on the generic /mdm/api/v1/core/lovs endpoint — fully browsable
// (paginated internally via fetchAllPages, not search-gated)
const LIVE_LOV_KEYS = new Set(['count', 'color', 'countType', 'source']);

// Most keys map to their UPPERCASE form for the `type` param, but a few use
// a different exact casing the API expects (e.g. 'CountType', not 'COUNTTYPE')
const LOVS_TYPE_PARAM: Record<string, string> = {
  countType: 'CountType',
};

// LOV types backed by the item-attributes endpoint, keyed by our field name ->
// the exact itemAttributeType string the API expects
const ITEM_ATTRIBUTE_TYPES: Record<string, string> = {
  shadeTag: 'Shade Tag',
  nature: 'Nature',
  specialTreatment: 'Special Treatment',
  strength: 'Strength',
  claim: 'Claim',
};

// Minimum search length before fetching — only for LOVs too large to browse in full
const SEARCH_MIN_CHARS: Record<string, number> = {
  shade: 2,
  BCP: 2,  // Blend Composition % — large lookup set, browsing in full was slow
  SCL: 2,  // Colour for Spun
  FCL: 2,  // Colour for Filament
  HCL: 2,  // Colour for Heather
  ECL: 2,  // Colour for Elastane
};

// Apparel attribute groups (the "UGG" column) — live via
// /datatex/yarn/lookups/search, itemTypeCode+uggCode scoped. Set shared with
// wizard-store.ts (see APPAREL_ATTRIBUTE_UGG_KEYS there for why).

// Safety cap on how many pages fetchAllPages will walk, in case a "last"
// flag is ever wrong or a field unexpectedly has far more records than expected
const MAX_PAGES = 40;
const PAGE_SIZE = 100;

interface ApiLovItem {
  code: string;
  name: string;
  isActive: boolean;
  oidParent: string;
}

interface ApiPagedResponse<T> {
  code: number;
  data: {
    content: T[];
    last: boolean;
    totalElements: number;
    totalPages: number;
  };
  status: string;
}

interface ApiFinishItem {
  code: string;
  name: string;
  oid: string;
}

interface ApiFinishResponse {
  code: number;
  data: ApiFinishItem[];
  status: string;
}

interface ApiRecipeTypeItem {
  content: string;
  oid: number;
  isActive: boolean;
  recipeSeries: string;
  markedRecipeNos: number;
}

interface ApiItemAttributeItem {
  valueName: string;
  valueDescription: string;
  valueTypeId: number;
}

interface ApiFiberItem {
  fiberName: string;
  isActive: boolean;
  oid: number;
}

interface ApiDatatexLookupItem {
  oid: number;
  description: string;
  lookupCode: string;
  itemTypeCode: string;
  uggCode: string;
  position: number;
  fieldType: string;
}

interface ApiDatatexLookupResponse {
  code: number;
  data: {
    content: ApiDatatexLookupItem[];
    last: boolean;
    totalElements: number;
    totalPages: number;
  };
  message: string;
  status: string;
  timestamp: string;
}

interface ApiBuyerItem {
  employeeCode: string;
  name: string;
  oid: number;
}

interface ApiUomItem {
  uomCode: string;
  uomName: string;
  oid: number;
  erpSource: string | null;
}

interface LovRequest {
  lovKey: string;
  params: Record<string, string>;
  q: string;
}

@Injectable({ providedIn: 'root' })
export class Lov {
  private readonly http = inject(HttpClient);

  options(
    key: Signal<string | undefined>,
    params: Signal<Record<string, string> | undefined>,
    search?: Signal<string>,
  ) {
    return resource<LovOption[], LovRequest | undefined>({
      params: (): LovRequest | undefined => {
        const k = key();
        const p = params();
        if (!k || p === undefined) return undefined;

        const q = search?.() ?? '';
        const minChars = SEARCH_MIN_CHARS[k] ?? 0;
        if (minChars > 0 && q.length < minChars) return undefined;

        return { lovKey: k, params: p, q };
      },
      loader: async ({ params: req }) => {
        if (!req) return [];
        if (req.lovKey === 'finish') return this.fetchFinish(req);
        if (req.lovKey === 'recipeType') return this.fetchRecipeType(req);
        if (req.lovKey === 'group') return this.fetchYarnGroups(req);
        if (req.lovKey === 'process') return this.fetchProcesses(req);
        if (req.lovKey === 'content') return this.fetchFibers(req);
        if (req.lovKey === 'buyer') return this.fetchBuyers(req);
        if (req.lovKey === 'uom') return this.fetchUoms(req);
        if (req.lovKey === 'shade') return this.fetchShade(req);
        if (ITEM_ATTRIBUTE_TYPES[req.lovKey]) return this.fetchItemAttribute(req);
        if (LIVE_LOV_KEYS.has(req.lovKey)) return this.fetchLovsEndpoint(req);
        if (APPAREL_ATTRIBUTE_UGG_KEYS.has(req.lovKey)) return this.fetchApparelAttribute(req);
        return this.fetchMock(req);
      },
    });
  }

  /**
   * Generic pager: repeatedly calls `fetchPage(pageNumber)` and concatenates
   * results until the API reports `last: true`, an empty page comes back, or
   * MAX_PAGES is hit. Used for every "browse all" LOV — these fields have at
   * most a few hundred options, so loading them fully up front (rather than
   * search-gating) keeps the dropdown behavior identical to a plain <select>.
   */
  private async fetchAllPages<T>(
    fetchPage: (pageNumber: number) => Promise<{ content: T[]; last: boolean }>,
  ): Promise<T[]> {
    const out: T[] = [];
    let page = 0;
    while (page < MAX_PAGES) {
      const res = await fetchPage(page);
      out.push(...res.content);
      if (res.last || res.content.length === 0) break;
      page++;
    }
    return out;
  }

  // ── /mdm/api/v1/core/lovs (count, color, process) ──────────────────────
  private async fetchLovsEndpoint(req: LovRequest): Promise<LovOption[]> {
    const items = await this.fetchAllPages<ApiLovItem>(async (pageNumber) => {
      const params: Record<string, string> = {
        type: LOVS_TYPE_PARAM[req.lovKey] ?? req.lovKey.toUpperCase(),
        pageNumber: String(pageNumber),
        pageSize: String(PAGE_SIZE),
        isActive: 'true',
      };
      const res = await firstValueFrom(
        this.http.post<ApiPagedResponse<ApiLovItem>>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/lovs`,
          null,
          { params },
        ),
      );
      return { content: res.data?.content ?? [], last: res.data?.last ?? true };
    });

    let opts = items
      .filter((i) => i.isActive)
      .map((i) => ({ value: i.name, label: i.name, code: i.code }));

    if (req.q) {
      const q = req.q.toLowerCase();
      opts = opts.filter((o) => o.label.toLowerCase().includes(q));
    }
    return opts;
  }

  // ── /mdm/api/v1/core/lovs — SHADE only, search-gated, never browsed in full ──
  private async fetchShade(req: LovRequest): Promise<LovOption[]> {
    const params: Record<string, string> = {
      type: 'SHADE',
      pageNumber: '0',
      pageSize: '50',
      isActive: 'true',
    };
    if (req.q) params['search'] = req.q;
    if (req.params['colorCode']) params['oidColor'] = req.params['colorCode'];

    const res = await firstValueFrom(
      this.http.post<ApiPagedResponse<ApiLovItem>>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/lovs`,
        null,
        { params },
      ),
    );

    return (res.data?.content ?? [])
      .filter((i) => i.isActive)
      .map((i) => ({ value: i.name, label: i.name, code: i.code }));
  }

  // ── /mdm/api/v1/core/yarn-groups ────────────────────────────────────────
  private async fetchYarnGroups(req: LovRequest): Promise<LovOption[]> {
    const items = await this.fetchAllPages<ApiLovItem>(async (pageNumber) => {
      const params: Record<string, string> = {
        pageNumber: String(pageNumber),
        pageSize: String(PAGE_SIZE),
        isActive: 'true',
      };
      const res = await firstValueFrom(
        this.http.post<ApiPagedResponse<ApiLovItem>>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/yarn-groups`,
          null,
          { params },
        ),
      );
      return { content: res.data?.content ?? [], last: res.data?.last ?? true };
    });

    let opts = items
      .filter((i) => i.isActive)
      .map((i) => ({ value: i.name, label: i.name, code: i.code }));

    if (req.q) {
      const q = req.q.toLowerCase();
      opts = opts.filter((o) => o.label.toLowerCase().includes(q));
    }
    return opts;
  }

  // ── /mdm/api/v1/core/processes ──────────────────────────────────────────
  // oidYarnGroup is optional server-side. Only ECRU's config has a `group`
  // field (dependsOn: ['groupCode']) so only ECRU filters by it — Twisting
  // and Covering don't collect a yarn group at all, so their process field
  // has no dependsOn and this fetches the unfiltered list.
  private async fetchProcesses(req: LovRequest): Promise<LovOption[]> {
    const items = await this.fetchAllPages<ApiLovItem>(async (pageNumber) => {
      const params: Record<string, string> = {
        pageNumber: String(pageNumber),
        pageSize: '500',
        isActive: 'true',
      };
      if (req.params['groupCode']) params['oidYarnGroup'] = req.params['groupCode'];
      if (req.params['formType']) params['formType'] = req.params['formType'];

      const res = await firstValueFrom(
        this.http.post<ApiPagedResponse<ApiLovItem>>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/processes`,
          null,
          { params },
        ),
      );
      return { content: res.data?.content ?? [], last: res.data?.last ?? true };
    });

    let opts = items
      .filter((i) => i.isActive)
      .map((i) => ({ value: i.name, label: i.name, code: i.code }));

    if (req.q) {
      const q = req.q.toLowerCase();
      opts = opts.filter((o) => o.label.toLowerCase().includes(q));
    }
    return opts;
  }

  // ── /mdm/api/v1/core/item-attributes (shadeTag, nature, specialTreatment, strength, claim) ──
  private async fetchItemAttribute(req: LovRequest): Promise<LovOption[]> {
    const attributeType = ITEM_ATTRIBUTE_TYPES[req.lovKey];

    const items = await this.fetchAllPages<ApiItemAttributeItem>(async (pageNumber) => {
      const params: Record<string, string> = {
        itemAttributeType: attributeType,
        pageNumber: String(pageNumber),
        pageSize: String(PAGE_SIZE),
      };
      const res = await firstValueFrom(
        this.http.post<ApiPagedResponse<ApiItemAttributeItem>>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/item-attributes`,
          null,
          { params },
        ),
      );
      return { content: res.data?.content ?? [], last: res.data?.last ?? true };
    });

    let opts = items.map((i) => ({
      value: i.valueName,
      label: i.valueDescription,
      code: String(i.valueTypeId),
    }));

    if (req.q) {
      const q = req.q.toLowerCase();
      opts = opts.filter((o) => o.label.toLowerCase().includes(q));
    }
    return opts;
  }

  // ── /mdm/api/v1/core/datatex/yarn/lookups/search (Apparel UGG-keyed fields) ──
  // itemTypeCode comes from wizard-store's lovParams (config.id — see
  // APPAREL_ATTRIBUTE_UGG_KEYS). description is shown in the dropdown and
  // also doubles as the stored value; oid is the id the create/save API
  // needs, carried as LovOption.code same as every other LOV here.
  // Cap on how many matches a single search-driven dropdown query fetches.
  // These fields are search-gated (SEARCH_MIN_CHARS) specifically because
  // their full lookup sets are large — paginating through everything on
  // every keystroke (even debounced) defeats the point of gating them.
  private readonly SEARCH_PAGE_SIZE = 30;

  private async fetchApparelAttribute(req: LovRequest): Promise<LovOption[]> {
    const itemTypeCode = req.params['itemTypeCode'];
    if (!itemTypeCode) return [];

    const searchCriteria = req.q ? [{ field: 'description', operation: 'like', value: req.q }] : [];

    if (req.q) {
      const body = {
        itemTypeCode,
        uggCode: req.lovKey,
        searchRequest: { searchCriteria, dataOperation: 'and', dataCompare: 'caseInsensitive' },
        sortBy: 'position',
        sortDirection: 'asc',
        pageNumber: 0,
        pageSize: this.SEARCH_PAGE_SIZE,
      };
      const res = await firstValueFrom(
        this.http.post<ApiDatatexLookupResponse>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/lookups/search`,
          body,
        ),
      );
      return (res.data?.content ?? []).map((i) => ({ value: i.description, label: i.description, code: String(i.oid) }));
    }

    // No search term (field not yet gated, or a non-search caller) — browse
    // the full set, same as every other "browse all" LOV in this file.
    const items = await this.fetchAllPages<ApiDatatexLookupItem>(async (pageNumber) => {
      const body = {
        itemTypeCode,
        uggCode: req.lovKey,
        searchRequest: { searchCriteria, dataOperation: 'and', dataCompare: 'caseInsensitive' },
        sortBy: 'position',
        sortDirection: 'asc',
        pageNumber,
        pageSize: PAGE_SIZE,
      };
      const res = await firstValueFrom(
        this.http.post<ApiDatatexLookupResponse>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/lookups/search`,
          body,
        ),
      );
      return { content: res.data?.content ?? [], last: res.data?.last ?? true };
    });

    return items.map((i) => ({ value: i.description, label: i.description, code: String(i.oid) }));
  }

  /**
   * Browses ALL values for a UGG code, with no itemTypeCode scoping — used
   * by Master Data's read-only "confirmed" list, which shows every value
   * for that code regardless of which item type it's used on. The
   * lookups/search endpoint's itemTypeCode param is documented as optional
   * (unlike its use in fetchApparelAttribute above, which always scopes to
   * one item type for form fields).
   */
  async listByUggCode(uggCode: string): Promise<LovOption[]> {
    const items = await this.fetchAllPages<ApiDatatexLookupItem>(async (pageNumber) => {
      const body = {
        uggCode,
        searchRequest: { searchCriteria: [], dataOperation: 'and', dataCompare: 'caseInsensitive' },
        sortBy: 'position',
        sortDirection: 'asc',
        pageNumber,
        pageSize: PAGE_SIZE,
      };
      const res = await firstValueFrom(
        this.http.post<ApiDatatexLookupResponse>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/lookups/search`,
          body,
        ),
      );
      return { content: res.data?.content ?? [], last: res.data?.last ?? true };
    });

    return items.map((i) => ({ value: i.description, label: i.description, code: String(i.oid) }));
  }

  // ── /mdm/api/v1/core/fibers (Content, in the composition field) ────────
  private async fetchFibers(req: LovRequest): Promise<LovOption[]> {
    const items = await this.fetchAllPages<ApiFiberItem>(async (pageNumber) => {
      const params: Record<string, string> = {
        pageNumber: String(pageNumber),
        pageSize: String(PAGE_SIZE),
        isActive: 'true',
      };
      const res = await firstValueFrom(
        this.http.post<ApiPagedResponse<ApiFiberItem>>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/fibers`,
          null,
          { params },
        ),
      );
      return { content: res.data?.content ?? [], last: res.data?.last ?? true };
    });

    let opts = items
      .filter((i) => i.isActive)
      .map((i) => ({ value: i.fiberName, label: i.fiberName, code: String(i.oid) }));

    if (req.q) {
      const q = req.q.toLowerCase();
      opts = opts.filter((o) => o.label.toLowerCase().includes(q));
    }
    return opts;
  }

  // ── /mdm/api/v1/core/buyers ──────────────────────────────────────────────
  private async fetchBuyers(req: LovRequest): Promise<LovOption[]> {
    const items = await this.fetchAllPages<ApiBuyerItem>(async (pageNumber) => {
      const params: Record<string, string> = {
        pageNumber: String(pageNumber),
        pageSize: String(PAGE_SIZE),
      };
      const res = await firstValueFrom(
        this.http.post<ApiPagedResponse<ApiBuyerItem>>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/buyers`,
          null,
          { params },
        ),
      );
      return { content: res.data?.content ?? [], last: res.data?.last ?? true };
    });

    let opts = items.map((i) => ({
      value: i.employeeCode,
      label: i.name,
      code: String(i.oid),
    }));

    if (req.q) {
      const q = req.q.toLowerCase();
      opts = opts.filter((o) => o.label.toLowerCase().includes(q));
    }
    return opts;
  }

  private async fetchFinish(req: LovRequest): Promise<LovOption[]> {
    const params: Record<string, string> = {};
    if (req.q) params['search'] = req.q;

    const res = await firstValueFrom(
      this.http.get<ApiFinishResponse>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/yarn-finishes`,
        { params },
      ),
    );

    return (res.data ?? []).map((i) => ({
      value: i.code,   // RW / MM / ML / DY — matches existing finish derive() checks
      label: i.name,
      code: i.oid,
    }));
  }

  private async fetchRecipeType(req: LovRequest): Promise<LovOption[]> {
    const items = await this.fetchAllPages<ApiRecipeTypeItem>(async (pageNumber) => {
      const params: Record<string, string> = {
        pageNumber: String(pageNumber),
        pageSize: String(PAGE_SIZE),
        isActive: 'true',
      };
      const res = await firstValueFrom(
        this.http.post<ApiPagedResponse<ApiRecipeTypeItem>>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/recipe-type`,
          null,
          { params },
        ),
      );
      return { content: res.data?.content ?? [], last: res.data?.last ?? true };
    });

    let opts = items
      .filter((i) => i.isActive)
      .map((i) => ({ value: i.content, label: i.content, code: String(i.oid) }));

    if (req.q) {
      const q = req.q.toLowerCase();
      opts = opts.filter((o) => o.label.toLowerCase().includes(q));
    }
    return opts;
  }

  // ── /mdm/api/v1/core/uoms ────────────────────────────────────────────────
  private async fetchUoms(req: LovRequest): Promise<LovOption[]> {
    const items = await this.fetchAllPages<ApiUomItem>(async (pageNumber) => {
      const params: Record<string, string> = {
        pageNumber: String(pageNumber),
        pageSize: String(PAGE_SIZE),
      };
      const res = await firstValueFrom(
        this.http.post<ApiPagedResponse<ApiUomItem>>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/uoms`,
          null,
          { params },
        ),
      );
      return { content: res.data?.content ?? [], last: res.data?.last ?? true };
    });

    let opts = items.map((i) => ({
      value: i.uomCode,
      label: i.uomName,
      code: String(i.oid),
    }));

    if (req.q) {
      const q = req.q.toLowerCase();
      opts = opts.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q));
    }
    return opts;
  }

  private async fetchMock(req: LovRequest): Promise<LovOption[]> {
    await new Promise((r) => setTimeout(r, 120));
    let opts = MOCK[req.lovKey] ?? [];
    if (req.q) {
      const q = req.q.toLowerCase();
      opts = opts.filter((o) => o.label.toLowerCase().includes(q));
    }
    return opts;
  }
}

const opt = (label: string, value = label, code?: string): LovOption => ({ value, label, ...(code ? { code } : {}) });

const MOCK: Record<string, LovOption[]> = {
  countType: [opt('NE'), opt('NM'), opt('Denier', 'DENIER'), opt('Tex', 'TEX'), opt('DN')],
  rawMaterial: [
    opt('Cotton (carded)'),
    opt('Cotton (combed)'),
    opt('Polyester (recycled)'),
    opt('Viscose'),
    opt('Modal'),
    opt('Nylon'),
    opt('Spandex'),
  ],
};
