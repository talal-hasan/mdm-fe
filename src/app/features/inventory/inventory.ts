import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SourceContext } from '../../core/auth/source-context';
import {
  Item,
  ItemDetail,
  ItemListQuery,
  ItemPage,
  SearchCriterion,
  YarnSearchResult,
} from './inventory.types';

interface ApiListResponse<T> {
  code: number;
  data: { content: T[]; last: boolean; totalElements: number; totalPages: number };
  status: string;
}

interface ApiDetailResponse {
  code: number;
  data: ItemDetail;
  status: string;
}

// Sort field -> real column name expected by sortBy
const SORT_FIELD_MAP: Record<string, string> = {
  modified: 'updatedAt',
};

const MAX_COMPENSATION_PAGES = 10; // safety cap when post-filtering out Draft rows client-side

@Injectable({ providedIn: 'root' })
export class Inventory {
  private readonly http = inject(HttpClient);
  private readonly sourceCtx = inject(SourceContext);

  private get isDatatex(): boolean {
    return this.sourceCtx.active() === 'datatex-apparel';
  }

  /**
   * Fetches one page of inventory items.
   *
   * `excludeStages` / `requireStages` express itemStage filtering. The
   * search API only supports a single 'eq'/'like' criterion per field
   * combined with AND logic — there's no server-side "IN (a, b)" or "NOT
   * IN" — so multi-value filtering (e.g. Datatex's two "final" stages,
   * Approved and AutoApproved) is done client-side: over-fetch and keep
   * only matching rows, walking forward pages until pageSize is satisfied
   * or MAX_COMPENSATION_PAGES is hit. A single requireStages value still
   * gets pushed down as a real server-side criterion since that case is
   * exact and doesn't need compensation.
   */
  async list(q: ItemListQuery, opts: { excludeStages?: string[]; requireStages?: string[] } = {}): Promise<ItemPage> {
    if (opts.requireStages?.length === 1) {
      return this.fetchPage(q, [this.stageCriterion(opts.requireStages[0])]);
    }
    if (opts.requireStages?.length) {
      const allow = new Set(opts.requireStages.map(normalizeStage));
      return this.fetchFiltered(q, (it) => allow.has(normalizeStage(it.itemStage)));
    }
    if (opts.excludeStages?.length) {
      const deny = new Set(opts.excludeStages.map(normalizeStage));
      return this.fetchFiltered(q, (it) => !deny.has(normalizeStage(it.itemStage)));
    }
    return this.fetchPage(q, []);
  }

  private stageCriterion(stage: string): SearchCriterion {
    return { filterKey: 'itemStage', value: stage, operation: 'eq' };
  }

  private buildCriteria(q: ItemListQuery, extra: SearchCriterion[]): SearchCriterion[] {
    const criteria: SearchCriterion[] = [...extra];
    if (q.filters.itemCode) criteria.push({ filterKey: 'itemCode', value: q.filters.itemCode, operation: 'like' });
    if (q.filters.description) criteria.push({ filterKey: 'description', value: q.filters.description, operation: 'like' });
    return criteria;
  }

  private async fetchPage(q: ItemListQuery, extraCriteria: SearchCriterion[]): Promise<ItemPage> {
    return this.isDatatex ? this.fetchPageDatatex(q, extraCriteria) : this.fetchPageOracle(q, extraCriteria);
  }

  private async fetchPageOracle(q: ItemListQuery, extraCriteria: SearchCriterion[]): Promise<ItemPage> {
    const body = {
      searchCriteria: this.buildCriteria(q, extraCriteria),
      dataOperation: 'and' as const,
      dataCompare: 'caseInsensitive' as const,
    };
    const res = await firstValueFrom(
      this.http.post<ApiListResponse<Record<string, unknown>>>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/inventory-items`,
        body,
        {
          params: {
            pageNumber: String(q.pageNumber),
            pageSize: String(q.pageSize),
            sortBy: SORT_FIELD_MAP[q.sort.field] ?? q.sort.field,
            sortDirection: q.sort.dir,
          },
        },
      ),
    );
    return {
      items: (res.data?.content ?? []).map(mapListItem),
      totalElements: res.data?.totalElements ?? 0,
      last: res.data?.last ?? true,
    };
  }

  // POST /datatex/yarn/items/search — pageNumber/pageSize/sortBy/sortDirection
  // travel inside the body here, unlike Oracle's query-param placement.
  private async fetchPageDatatex(q: ItemListQuery, extraCriteria: SearchCriterion[]): Promise<ItemPage> {
    const body = {
      searchRequest: {
        searchCriteria: this.buildCriteria(q, extraCriteria),
        dataOperation: 'and' as const,
        dataCompare: 'caseInsensitive' as const,
      },
      sortBy: SORT_FIELD_MAP[q.sort.field] ?? q.sort.field,
      sortDirection: q.sort.dir,
      pageNumber: q.pageNumber,
      pageSize: q.pageSize,
    };
    const res = await firstValueFrom(
      this.http.post<ApiListResponse<Record<string, unknown>>>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/items/search`,
        body,
      ),
    );
    return {
      items: (res.data?.content ?? []).map(mapDatatexListItem),
      totalElements: res.data?.totalElements ?? 0,
      last: res.data?.last ?? true,
    };
  }

  // Compensated pagination: fetch pages of the requested size, keep only
  // rows the predicate accepts, and keep pulling subsequent pages until the
  // caller's pageSize is satisfied or we've exhausted MAX_COMPENSATION_PAGES.
  private async fetchFiltered(q: ItemListQuery, keep: (it: Item) => boolean): Promise<ItemPage> {
    const collected: Item[] = [];
    let page = q.pageNumber;
    let last = true;
    let totalElements = 0;
    let hops = 0;

    while (collected.length < q.pageSize && hops < MAX_COMPENSATION_PAGES) {
      const raw = await this.fetchPage({ ...q, pageNumber: page }, []);
      totalElements = raw.totalElements;
      collected.push(...raw.items.filter(keep));
      last = raw.last;
      if (raw.last) break;
      page++;
      hops++;
    }

    return { items: collected.slice(0, q.pageSize), totalElements, last };
  }

  /**
   * Full item detail by oid — powers the slide-over detail panel and the
   * Dyed "Choose Existing Source Yarn To Copy" field-population flow.
   */
  async getDetailByOid(oid: number): Promise<ItemDetail | null> {
    return this.isDatatex ? this.getDatatexDetailByOid(oid) : this.getOracleDetailByOid(oid);
  }

  private async getOracleDetailByOid(oid: number): Promise<ItemDetail | null> {
    const res = await firstValueFrom(
      this.http.post<ApiDetailResponse>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/inventory-items/detail`,
        { searchCriteria: [], dataOperation: 'and', dataCompare: 'caseInsensitive' },
        { params: { oidItem: String(oid) } },
      ),
    );
    return res.data ?? null;
  }

  // Datatex has no dedicated per-oid detail endpoint — /items/search already
  // returns the full record (including linked colors/compositions), so an
  // oid-filtered search with pageSize 1 stands in for a detail fetch.
  private async getDatatexDetailByOid(oid: number): Promise<ItemDetail | null> {
    const res = await firstValueFrom(
      this.http.post<ApiListResponse<Record<string, unknown>>>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/items/search`,
        {
          oid,
          searchRequest: { searchCriteria: [], dataOperation: 'and', dataCompare: 'caseInsensitive' },
          pageNumber: 0,
          pageSize: 1,
        },
      ),
    );
    const raw = res.data?.content?.[0];
    return raw ? mapDatatexDetail(raw) : null;
  }

  /**
   * Generic inventory search — used by the Twisting/Covering component-add
   * dialog. Searches by description (contains), active items only would
   * ideally be enforced by the backend; kept broad here since no isActive
   * param is documented for this endpoint. Oracle-only — this powers Hosiery
   * component pickers, which don't apply to Apparel yarn items.
   */
  async searchInventoryItems(q: string): Promise<YarnSearchResult[]> {
    if (q.trim().length < 2) return [];
    const res = await firstValueFrom(
      this.http.post<ApiListResponse<Record<string, unknown>>>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/inventory-items`,
        {
          searchCriteria: [{ filterKey: 'description', value: q, operation: 'like' }],
          dataOperation: 'and',
          dataCompare: 'caseInsensitive',
        },
        { params: { pageNumber: '0', pageSize: '20' } },
      ),
    );
    return (res.data?.content ?? []).map(mapSearchResult);
  }

  /**
   * Dyed-only base yarn search — powers Dyed's "Choose Existing Source Yarn"
   * / "...To Copy" lookup so only dye-eligible base yarns are offered.
   * Oracle-only, same reasoning as searchInventoryItems above.
   */
  async searchDyedBaseItems(q: string): Promise<YarnSearchResult[]> {
    if (q.trim().length < 2) return [];
    const res = await firstValueFrom(
      this.http.post<ApiListResponse<Record<string, unknown>>>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/inventory-items/dyed-base-items`,
        null,
        { params: { search: q, formType: 'DYED_YARN', pageNumber: '0', pageSize: '20' } },
      ),
    );
    return (res.data?.content ?? []).map(mapSearchResult);
  }
}

function normalizeStage(s: string): string {
  return (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function mapListItem(raw: Record<string, unknown>): Item {
  return {
    oid: Number(raw['oid'] ?? 0),
    itemCode: String(raw['itemCode'] ?? ''),
    description: String(raw['description'] ?? ''),
    itemStage: String(raw['itemStage'] ?? ''),
    itemType: String(raw['itemType'] ?? ''),
    uom: String(raw['uom'] ?? ''),
    isActive: Boolean(raw['isActive']),
    modified: (raw['dateModifiedDisplay'] as string) ?? null,
  };
}

function mapDatatexListItem(raw: Record<string, unknown>): Item {
  return {
    oid: Number(raw['oid'] ?? 0),
    itemCode: String(raw['itemCode'] ?? ''),
    description: String(raw['description'] ?? ''),
    itemStage: String(raw['itemStage'] ?? ''),
    itemType: String(raw['itemType'] ?? raw['itemTypeCode'] ?? ''),
    uom: String(raw['uom'] ?? ''),
    isActive: Boolean(raw['isActive']),
    modified: (raw['dateModifiedDisplay'] as string) ?? (raw['updatedAtDisplay'] as string) ?? null,
  };
}

// Maps DatatexYarnItemLookupDto onto the same ItemDetail shape the Oracle
// detail endpoint returns, so item-detail-panel and everything downstream
// (similarity check, Dyed copy-mode) works unmodified regardless of source.
// Fields with no Datatex equivalent (subAssemblies) become empty; fields
// unique to Datatex (colors, compositions, datatexIdentifier, companyCode,
// itemTypeCode) are folded into `metadata`, which the Attributes tab already
// renders generically as key/value rows.
export function mapDatatexDetail(raw: Record<string, unknown>): ItemDetail {
  const colors = (raw['colors'] as Record<string, unknown>[] | undefined) ?? [];
  const compositions = (raw['compositions'] as Record<string, unknown>[] | undefined) ?? [];
  const metadata: Record<string, unknown> = { ...((raw['metadata'] as Record<string, unknown>) ?? {}) };
  if (raw['itemTypeCode'] != null) metadata['itemTypeCode'] = raw['itemTypeCode'];
  if (raw['datatexIdentifier'] != null) metadata['datatexIdentifier'] = raw['datatexIdentifier'];
  if (raw['companyCode'] != null) metadata['companyCode'] = raw['companyCode'];
  colors.forEach((c, i) => {
    metadata[`color${i + 1}`] = `${c['colorDescription'] ?? ''} (${c['colorCode'] ?? ''})`.trim();
  });
  compositions.forEach((c, i) => {
    metadata[`composition${i + 1}`] = `${c['compositionDescription'] ?? ''} ${c['ratio'] ?? ''}%`.trim();
  });

  const organizationOids = (raw['organizationOids'] as number[] | undefined) ?? [];

  return {
    oid: Number(raw['oid'] ?? 0),
    itemCode: String(raw['itemCode'] ?? ''),
    description: String(raw['description'] ?? ''),
    itemStage: String(raw['itemStage'] ?? ''),
    itemType: String(raw['itemType'] ?? raw['itemTypeCode'] ?? ''),
    uom: String(raw['uom'] ?? ''),
    hsCode: (raw['hsCode'] as string) ?? null,
    hsCodeDesc: (raw['hsCodeDesc'] as string) ?? null,
    isActive: Boolean(raw['isActive']),
    isTraceable: Boolean(raw['isTraceable']),
    isSpecialItem: Boolean(raw['isSpecialItem']),
    isImported: Boolean(raw['isImported']),
    isStockItem: Boolean(raw['isStockItem']),
    isSync: Boolean(raw['isSync']),
    isContentRatioPushToErp: Boolean(raw['isContentRatioPushToErp']),
    isSubassemblyKnown: Boolean(raw['isSubassemblyKnown']),
    isSubAssemblyVerified: Boolean(raw['isSubAssemblyVerified']),
    leadTime: Number(raw['leadTime'] ?? 0),
    moq: Number(raw['moq'] ?? 0),
    eoq: Number(raw['eoq'] ?? 0),
    minDays: Number(raw['minDays'] ?? 0),
    maxDays: Number(raw['maxDays'] ?? 0),
    reorderLevel: Number(raw['reorderLevel'] ?? 0),
    safetyStockDays: Number(raw['safetyStockDays'] ?? 0),
    recipeSeries: (raw['recipeSeries'] as string) ?? null,
    contentRecipeSeries: (raw['contentRecipeSeries'] as number) ?? null,
    oidContentRecipeType: (raw['oidContentRecipeType'] as number) ?? null,
    erpSourceName: (raw['erpSourceName'] as string) ?? null,
    oidErpItem: (raw['oidErpItem'] as number) ?? null,
    oidErpSource: (raw['oidErpSource'] as number) ?? null,
    mrpRefKey: (raw['mrpRefKey'] as number) ?? null,
    dateModified: (raw['dateModified'] as number) ?? null,
    dateModifiedDisplay: (raw['dateModifiedDisplay'] as string) ?? null,
    createdAtDisplay: (raw['createdAtDisplay'] as string) ?? null,
    updatedAtDisplay: (raw['updatedAtDisplay'] as string) ?? null,
    // Datatex search only returns bare organization oids, not joined
    // names — shown as "Org <oid>" until/unless a joined name becomes
    // available from the backend.
    assignedOrganizations: organizationOids.map((oidOrg) => ({
      organizationId: oidOrg,
      organizationCode: String(oidOrg),
      organizationName: `Org ${oidOrg}`,
    })),
    organizationOids,
    subAssemblies: [],
    subAssemblyCount: Number(raw['subAssemblyCount'] ?? 0),
    metadata,
  };
}

function mapSearchResult(raw: Record<string, unknown>): YarnSearchResult {
  return {
    oid: Number(raw['oid'] ?? 0),
    itemCode: String(raw['itemCode'] ?? ''),
    description: String(raw['description'] ?? ''),
  };
}
