import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import type { HistoryEntry } from '../requested-items/similarity';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { SourceContext } from '../../core/auth/source-context';
import { ApiError, ApiErrorDetail } from '../item-wizard/api-error';
import { toEpochMs } from './item-list-tools';
import {
  Item,
  ItemDetail,
  ItemListQuery,
  ItemPage,
  SearchCriterion,
  SubAssembly,
  YarnSearchResult,
} from './inventory.types';

// Local/Import/Third Party/Free Of Cost — the yarnSource enum this endpoint
// documents, same values the wizard's own hidden `source` field uses
// ('Local'/'Import') plus the two it never offers (an item opened through
// the wizard is always Local or Import, never Third Party/Free Of Cost).
export type SourceVariant = 'Local' | 'Import' | 'Third Party' | 'Free Of Cost';

export interface AddSourceVariantsRequest {
  sources: SourceVariant[];
  organizationOids?: number[];
  employeeCode: string;
  employeeName: string;
  comments?: string;
}

export interface SourceVariantResult {
  source: SourceVariant;
  oidItem: number | null;
  itemStage: string | null;
  created: boolean;
  message: string | null;
}

export interface AddSourceVariantsResult {
  sourceItemOid: number;
  variants: SourceVariantResult[];
}

interface ApiEnvelope<T> {
  status: string;
  code: number;
  message: string;
  data: T | null;
  error: ApiErrorDetail | null;
}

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
   * Approved and AutoApproved) is done client-side on whatever one page
   * comes back. A single requireStages value still gets pushed down as a
   * real server-side criterion, which needs no filtering at all.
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
    const params: Record<string, string> = {
      pageNumber: String(q.pageNumber),
      pageSize: String(q.pageSize),
      sortBy: SORT_FIELD_MAP[q.sort.field] ?? q.sort.field,
      sortDirection: q.sort.dir,
    };
    // Omitted entirely (rather than sent as an empty string) when unset —
    // /inventory-items treats true/false/omitted as active-only/inactive
    // -only/both, per searchInventoryItems' own doc comment above.
    if (q.filters.active !== undefined) params['isActive'] = String(q.filters.active);
    const res = await firstValueFrom(
      this.http.post<ApiListResponse<Record<string, unknown>>>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/inventory-items`,
        body,
        { params },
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
    const body: Record<string, unknown> = {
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
    // Same isActive filter as Oracle, sent body-level here — see
    // searchApparelItems above, which already sends isActive on this exact
    // endpoint. Omitted (rather than sent as undefined) when unset.
    if (q.filters.active !== undefined) body['isActive'] = q.filters.active;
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

  /**
   * Fetches ONE page and keeps the rows the predicate accepts.
   *
   * This previously walked forward through pages until it had collected a
   * full pageSize of matches (capped at ten). On a table where nearly every
   * row is filtered out — Requested Items, where all but a handful of items
   * are already approved — that meant up to ten sequential round-trips on
   * every single load, which is what made the screen slow to open even
   * though it had four rows to show.
   *
   * Now it is one request per user action. `last` still comes from the
   * server's own paging, so "Load more" fetches the next page only when the
   * user asks for it. A page can legitimately return zero matches; that is
   * the same trade-off the CMS list already makes, and it is strictly
   * better than spending ten requests to discover the same thing.
   */
  private async fetchFiltered(q: ItemListQuery, keep: (it: Item) => boolean): Promise<ItemPage> {
    const raw = await this.fetchPage(q, []);
    return { items: raw.items.filter(keep), totalElements: raw.totalElements, last: raw.last };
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
    if (!res.data) return null;
    // Older/imported items predate the structured content flow and come
    // back without the array at all.
    return { ...res.data, contentComponents: res.data.contentComponents ?? [] };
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
          // No searchRequest: filtering is by oid alone, and an empty
          // searchCriteria array fails SearchRequest's own validation.
          pageNumber: 0,
          pageSize: 1,
        },
      ),
    );
    const raw = res.data?.content?.[0];
    return raw ? mapDatatexDetail(raw) : null;
  }

  /**
   * Datatex yarn search for the "start from an existing yarn" picker.
   *
   * Deliberately sends no itemTypeCode — same reasoning as dropping
   * formType from the Oracle base-yarn lookups: scoping narrowed the list
   * to what the current form already produces, when the point is to start
   * from any existing yarn. The fill applies whatever the picked record can
   * answer for and leaves the rest.
   */
  async searchApparelItems(q: string, itemTypeCodes?: string[]): Promise<YarnSearchResult[]> {
    if (q.trim().length < 2) return [];
    const search = async (itemTypeCode?: string) => {
      const res = await firstValueFrom(
        this.http.post<ApiListResponse<Record<string, unknown>>>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/items/search`,
          {
            isActive: true,
            ...(itemTypeCode ? { itemTypeCode } : {}),
            searchRequest: {
              searchCriteria: [{ filterKey: 'description', value: q, operation: 'like' }],
              dataOperation: 'and',
              dataCompare: 'caseInsensitive',
            },
            pageNumber: 0,
            pageSize: 20,
          },
        ),
      );
      return res.data?.content ?? [];
    };

    if (!itemTypeCodes?.length) return (await search()).filter(keepActive).map(mapSearchResult);

    // Restricted picker (DSY's source yarn: RSY or FIL only) -- one search
    // per type, and the type re-checked on each row so the restriction
    // holds even if the endpoint ignores the itemTypeCode filter.
    const allowed = new Set(itemTypeCodes);
    const pages = await Promise.all(itemTypeCodes.map((t) => search(t)));
    const seen = new Set<number>();
    return pages
      .flat()
      .filter(keepActive)
      .filter((raw) => allowed.has(String(raw['itemTypeCode'] ?? '')))
      .filter((raw) => {
        const oid = Number(raw['oid'] ?? 0);
        if (seen.has(oid)) return false;
        seen.add(oid);
        return true;
      })
      .map(mapSearchResult);
  }

  /**
   * The full Datatex record for one item, unmapped.
   *
   * getDatatexDetailByOid folds colors/compositions down into display
   * strings for the detail panel; the wizard needs the structured arrays and
   * the raw metadata map to copy a yarn forward, so this returns the record
   * as the API sent it.
   */
  async getApparelItemRaw(oid: number): Promise<Record<string, unknown> | null> {
    const res = await firstValueFrom(
      this.http.post<ApiListResponse<Record<string, unknown>>>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/datatex/yarn/items/search`,
        {
          oid,
          // No searchRequest: filtering is by oid alone, and an empty
          // searchCriteria array fails SearchRequest's own validation.
          pageNumber: 0,
          pageSize: 1,
        },
      ),
    );
    return res.data?.content?.[0] ?? null;
  }

  /**
   * Generic inventory search — used by the Twisting/Covering component-add
   * dialog. Searches by description (contains), restricted to active items:
   * /inventory-items documents an `isActive` query param (true=active,
   * false=inactive, omitted=all), so the filtering happens server-side.
   * keepActive() below is a second line of defence. Oracle-only — this
   * powers Hosiery component pickers, which don't apply to Apparel items.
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
        { params: { pageNumber: '0', pageSize: '20', isActive: 'true' } },
      ),
    );
    return (res.data?.content ?? []).filter(keepActive).map(mapSearchResult);
  }

  /**
   * Base yarn search for Dyed's "Select source yarn" lookup.
   *
   * Deliberately sends no formType: scoping the call to DYED_YARN narrowed
   * the candidate list to what that form already produces, when what a dyed
   * item needs to start from is the unscoped base-yarn list. formType is an
   * optional param on this endpoint, so omitting it returns the full set.
   *
   * Unlike /inventory-items, this endpoint takes no isActive param (its
   * documented params are search/pageNumber/pageSize/formType/innerYarn),
   * so inactive rows are dropped here instead — the row DTO carries the
   * flag either way.
   */
  /**
   * Dyed's "Select source yarn": only Raw White, Melange and Marl yarns
   * can be dyed, so every other finish (an already-dyed yarn, chiefly) is
   * left out of the list. A larger page is asked for since some of it is
   * filtered away here.
   */
  async searchDyedBaseItems(q: string): Promise<YarnSearchResult[]> {
    const raws = await this.fetchBaseItems(q, { pageSize: '50' });
    return raws.filter(isDyeableFinish).map(mapSearchResult);
  }

  /**
   * Source-yarn search. /dyed-base-items returns a different candidate set
   * per form when formType is given -- raw white returns raw white yarns,
   * and covering returns the elastomeric inner-yarn list when innerYarn is
   * set. That last case is the one the generic inventory search could never
   * produce. With formType omitted the endpoint returns the unscoped list.
   */
  async searchBaseItems(q: string, formType?: string, innerYarn = false): Promise<YarnSearchResult[]> {
    const params: Record<string, string> = {};
    if (formType) params['formType'] = formType;
    if (innerYarn) params['innerYarn'] = 'true';
    return (await this.fetchBaseItems(q, params)).map(mapSearchResult);
  }

  private async fetchBaseItems(q: string, extra: Record<string, string>): Promise<Record<string, unknown>[]> {
    if (q.trim().length < 2) return [];
    const params: Record<string, string> = {
      search: q,
      pageNumber: '0',
      pageSize: '20',
      ...extra,
    };

    const res = await firstValueFrom(
      this.http.post<ApiListResponse<Record<string, unknown>>>(
        `${environment.apiBaseUrl}/mdm/api/v1/core/inventory-items/dyed-base-items`,
        null,
        { params },
      ),
    );
    return (res.data?.content ?? []).filter(keepActive);
  }

  /**
   * Adds organizations to an already-existing local inventory item —
   * replaces the FULL organization link set for that item (the endpoint's
   * own description: "Replaces the organization links"), so this always
   * sends the union of what's already assigned plus what's newly chosen,
   * never the new picks alone.
   */
  async addOrganizations(oidItem: number, organizationOids: number[]): Promise<string> {
    // Answers {status, code, message} with no `data` at all — success is
    // the status alone, and the message is what the user should see.
    const res = await this.postEnvelope<Record<string, unknown>>(
      '/mdm/api/v1/core/imports/inventory-item-organizations',
      { oidItem, organizationOids },
    );
    return res.message || 'Organizations updated.';
  }

  /**
   * Requests one or more additional source variants (Local/Import/Third
   * Party/Free Of Cost) for an already-existing item. Picking Import
   * creates a brand-new item with its own item code (per the endpoint's
   * own description) — the caller should treat `variants[].oidItem` as a
   * distinct item from the one this call was made against, not an update
   * to it.
   */
  async addSourceVariants(oidItem: number, body: AddSourceVariantsRequest): Promise<AddSourceVariantsResult> {
    return this.post<AddSourceVariantsResult>(
      `/mdm/api/v1/core/imports/inventory-item-source-variants?oidItem=${oidItem}`,
      body,
    );
  }

  /** GET /sub-assemblies?oidItem=… — the item detail call already returns
   *  this same list (d.subAssemblies), so this is only needed to refresh
   *  it after a save without reloading the whole item detail. */
  async getSubAssemblies(oidItem: number): Promise<SubAssembly[]> {
    const res = await firstValueFrom(
      this.http.get<ApiEnvelope<SubAssembly[]>>(`${environment.apiBaseUrl}/mdm/api/v1/core/sub-assemblies`, {
        params: { oidItem: String(oidItem) },
      }),
    );
    if (res.status !== 'SUCCESS' || res.data == null) throw new ApiError(res.message, res.error);
    return res.data;
  }

  /**
   * Creates/updates sub-assembly rows. `ratio` is a FRACTION (0.01–1.0),
   * not a percentage — the endpoint's own schema, and consistent with
   * SubAssembly.ratio being a fraction (0.1 = 10%) everywhere it's read.
   *
   * `oid` is the existing row's oid: given, that exact row is changed
   * (item and/or ratio); omitted, a new row is added. The employee and
   * comment are recorded against the change in the sub-assembly history.
   */
  async saveSubAssemblies(
    rows: { oid?: number; oidInventoryItem: number; oidSubInventoryItem: number; ratio: number }[],
    actor: { employeeCode?: string; employeeName?: string; comments?: string } = {},
  ): Promise<SubAssembly[]> {
    return this.post<SubAssembly[]>('/mdm/api/v1/core/sub-assemblies', { ...actor, subAssemblies: rows });
  }

  /** GET /sub-assemblies/history?oidItem=… — every addition and update made
   *  to the item's sub-assemblies, with before/after row snapshots. */
  async getSubAssemblyHistory(oidItem: number): Promise<HistoryEntry[]> {
    const res = await firstValueFrom(
      this.http.get<ApiEnvelope<HistoryEntry[]>>(`${environment.apiBaseUrl}/mdm/api/v1/core/sub-assemblies/history`, {
        params: { oidItem: String(oidItem) },
      }),
    );
    if (res.status !== 'SUCCESS') throw new ApiError(res.message, res.error);
    return res.data ?? [];
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    const res = await this.postEnvelope<T>(path, body);
    if (res.data == null) throw new ApiError(res.message, res.error);
    return res.data;
  }

  /** The POST with only `status` deciding success — for endpoints that
   *  answer SUCCESS with no `data` (the whole envelope is returned). */
  private async postEnvelope<T>(path: string, body: unknown): Promise<ApiEnvelope<T>> {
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
    if (res.status !== 'SUCCESS') throw new ApiError(res.message, res.error);
    return res;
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
    modifiedAt: toEpochMs(raw['dateModified'] ?? raw['updatedAt']),
  };
}

function mapDatatexListItem(raw: Record<string, unknown>): Item {
  return {
    oid: Number(raw['oid'] ?? 0),
    itemCode: String(raw['itemCode'] ?? ''),
    description: String(raw['description'] ?? ''),
    itemStage: String(raw['itemStage'] ?? ''),
    itemType: String(raw['itemType'] ?? raw['itemTypeCode'] ?? ''),
    itemTypeCode: raw['itemTypeCode'] != null ? String(raw['itemTypeCode']) : undefined,
    uom: String(raw['uom'] ?? ''),
    isActive: Boolean(raw['isActive']),
    modified: (raw['dateModifiedDisplay'] as string) ?? (raw['updatedAtDisplay'] as string) ?? null,
    modifiedAt: toEpochMs(raw['dateModified'] ?? raw['updatedAt']),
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
    contentComponents: (raw['contentComponents'] as ItemDetail['contentComponents'] | undefined) ?? [],
    oid: Number(raw['oid'] ?? 0),
    itemCode: String(raw['itemCode'] ?? ''),
    description: String(raw['description'] ?? ''),
    itemStage: String(raw['itemStage'] ?? ''),
    itemType: String(raw['itemType'] ?? raw['itemTypeCode'] ?? ''),
    yarnGroup: String(raw['yarnGroup'] ?? ''),
    yarnSubGroup: String(raw['yarnSubGroup'] ?? ''),
    yarnSubGroups: (raw['yarnSubGroups'] as string[] | undefined) ?? [],
    uom: String(raw['uom'] ?? ''),
    hsCode: (raw['hsCode'] as string) ?? null,
    hsCodeDesc: (raw['hsCodeDesc'] as string) ?? null,
    isActive: Boolean(raw['isActive']),
    isTraceable: Boolean(raw['isTraceable']),
    isSpecialItem: Boolean(raw['isSpecialItem']),
    isImported: Boolean(raw['isImported']),
    isLocalItem: Boolean(raw['isLocalItem']),
    isImportItem: Boolean(raw['isImportItem']),
    isThirdPartyItem: Boolean(raw['isThirdPartyItem']),
    isFreeOfCostItem: Boolean(raw['isFreeOfCostItem']),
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

/**
 * Drops a row only when it is EXPLICITLY inactive. Deliberately not
 * `Boolean(raw['isActive'])`: if a response ever omits the flag, treating
 * missing as false would empty the picker entirely. Missing means "not
 * known to be inactive", so the row stays.
 */
function keepActive(raw: Record<string, unknown>): boolean {
  return raw['isActive'] !== false;
}

// Finishes a Dyed item can start from: Raw White, Melange, Marl -- as the
// short code, the yarn-finish enum member or the display name.
const DYEABLE_FINISHES = new Set(['RW', 'MM', 'ML', 'RAWWHITE', 'RAW WHITE', 'MELANGE', 'MARL']);
// The item code's fourth segment is the finish (YH.120-12-11-<finish>-9682.LC):
// 10 dyed, 11 melange, 12 marl, 13 raw white.
const DYEABLE_FINISH_SEGMENTS = new Set(['11', '12', '13']);

/** The record's own finish where it carries one, else the item code's
 *  finish segment. A record with neither is left out. */
function isDyeableFinish(raw: Record<string, unknown>): boolean {
  const md = (raw['metadata'] ?? {}) as Record<string, unknown>;
  const finish = [raw['yarnFinish'], raw['finish'], raw['finishCode'], md['yarnFinish'], md['finish']].find(
    (v) => v != null && String(v).trim() !== '',
  );
  if (finish != null) return DYEABLE_FINISHES.has(String(finish).trim().toUpperCase());
  const seg = String(raw['itemCode'] ?? '').split('.')[1]?.split('-')[3];
  return seg != null && DYEABLE_FINISH_SEGMENTS.has(seg);
}

function mapSearchResult(raw: Record<string, unknown>): YarnSearchResult {
  return {
    oid: Number(raw['oid'] ?? 0),
    itemCode: String(raw['itemCode'] ?? ''),
    description: String(raw['description'] ?? ''),
  };
}
