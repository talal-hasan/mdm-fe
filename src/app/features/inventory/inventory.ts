import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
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

  /**
   * Fetches one page of inventory items.
   *
   * `excludeStage` / `requireStage` express itemStage filtering. The API's
   * searchCriteria only supports 'eq' and 'like' (also 'gte'/'lte' for ranges) — there's no
   * "not equal", so excluding Draft (Inventory tab) can't be expressed as a
   * single server-side criterion. For that case we over-fetch and filter
   * client-side, walking forward pages until we've collected pageSize
   * matching rows or run out (capped at MAX_COMPENSATION_PAGES to avoid an
   * unbounded loop against a very Draft-heavy dataset).
   */
  async list(q: ItemListQuery, opts: { excludeStage?: string; requireStage?: string } = {}): Promise<ItemPage> {
    if (opts.requireStage) {
      return this.fetchPage(q, [this.stageCriterion(opts.requireStage)]);
    }
    if (opts.excludeStage) {
      return this.fetchExcluding(q, opts.excludeStage);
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

  // Compensated pagination: fetch pages of the requested size, drop rows
  // matching excludeStage, and keep pulling subsequent pages until the
  // caller's pageSize is satisfied or we've exhausted MAX_COMPENSATION_PAGES.
  private async fetchExcluding(q: ItemListQuery, excludeStage: string): Promise<ItemPage> {
    const collected: Item[] = [];
    let page = q.pageNumber;
    let last = true;
    let totalElements = 0;
    let hops = 0;

    while (collected.length < q.pageSize && hops < MAX_COMPENSATION_PAGES) {
      const raw = await this.fetchPage({ ...q, pageNumber: page }, []);
      totalElements = raw.totalElements;
      const kept = raw.items.filter((it) => it.itemStage?.toUpperCase() !== excludeStage.toUpperCase());
      collected.push(...kept);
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
    const res = await firstValueFrom(
      this.http.post<ApiDetailResponse>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/inventory-items/detail`,
        { searchCriteria: [], dataOperation: 'and', dataCompare: 'caseInsensitive' },
        { params: { oidItem: String(oid) } },
      ),
    );
    return res.data ?? null;
  }

  /**
   * Generic inventory search — used by the Twisting/Covering component-add
   * dialog. Searches by description (contains), active items only would
   * ideally be enforced by the backend; kept broad here since no isActive
   * param is documented for this endpoint.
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

function mapSearchResult(raw: Record<string, unknown>): YarnSearchResult {
  return {
    oid: Number(raw['oid'] ?? 0),
    itemCode: String(raw['itemCode'] ?? ''),
    description: String(raw['description'] ?? ''),
  };
}