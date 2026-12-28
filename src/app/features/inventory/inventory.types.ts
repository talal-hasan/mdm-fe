// ── Generic search-criteria contract used by all /inventory-items endpoints ──
export type SearchOperation = 'eq' | 'like' | 'gte' | 'lte';

export interface SearchCriterion {
  filterKey: string;
  value: string;
  operation: SearchOperation;
}

export interface SearchRequestBody {
  searchCriteria: SearchCriterion[];
  dataOperation: 'and' | 'or';
  dataCompare: 'caseInsensitive' | 'caseSensitive';
}

// ── List row shape ───────────────────────────────────────────────────────
// NOTE: the exact list-response field names weren't available when this was
// wired (no sample JSON for /inventory-items list, only its request schema).
// Mapped conservatively from the fields the detail endpoint confirms exist
// (oid, itemCode, description, itemStage, itemType, uom, isActive,
// dateModified/dateModifiedDisplay). Adjust `mapListItem` in inventory.ts if
// the real list response uses different key names.
export interface Item {
  oid: number;
  itemCode: string;
  description: string;
  itemStage: string; // e.g. 'DRAFT', 'APPROVED', 'PENDING_L1', 'PENDING_L2', 'REJECTED'
  itemType: string;
  // Datatex only: the yarn item type code (RSY, DSY, FIL, MLY, SPX).
  itemTypeCode?: string;
  uom: string;
  isActive: boolean;
  modified: string | null;
  /** Modified date as epoch ms, for the Modified date filter. */
  modifiedAt?: number | null;
}

export interface ItemFilters {
  itemCode?: string;
  description?: string;
  // Modified-date range, YYYY-MM-DD, inclusive. Matched in the browser on the
  // rows already loaded (the list API has no documented date criterion), so
  // it never reaches the request -- see Inventory.buildCriteria.
  modifiedFrom?: string;
  modifiedTo?: string;
  // true = active only, false = inactive only, undefined = both. Sent as
  // the isActive query param (Oracle) / body field (Datatex) that
  // /inventory-items and /datatex/yarn/items/search both already document
  // — see Inventory.fetchPageOracle/fetchPageDatatex.
  active?: boolean;
}

export interface ItemSort {
  field: 'itemCode' | 'description' | 'oid' | 'updatedAt';
  dir: 'asc' | 'desc';
}

export interface ItemListQuery {
  filters: ItemFilters;
  sort: ItemSort;
  pageNumber: number;
  pageSize: number;
}

export interface ItemPage {
  items: Item[];
  totalElements: number;
  last: boolean;
}

// ── Full item detail (slide-over panel + Dyed copy-mode) ───────────────────
export interface AssignedOrganization {
  organizationId: number;
  organizationCode: string;
  organizationName: string;
}

export interface SubAssembly {
  oid: number;
  oidInventoryItem: number;
  ratio: number; // fraction, e.g. 0.1 = 10%
  subInventoryItemOid: number;
  subInventoryItemCode: string;
  subInventoryItemDescription: string;
  suggestedInventoryItemOids: number[];
}

/**
 * One row of an item's structured content breakdown, as stored when the
 * item was opened. The detail endpoint returns the original text for each
 * part rather than the oids — this is a display record, not something the
 * wizard re-edits.
 */
export interface ContentComponentDetail {
  componentSequence: number;
  certificateOriginal: string | null;
  brandOriginal: string | null;
  prefixOriginal: string | null;
  fiberOriginal: string | null;
  postfixOriginal: string | null;
  ratio: number;
}

export interface ItemDetail {
  oid: number;
  // Oracle detail only: the item's buyer (buyer oid + display name).
  buyerId?: number | null;
  buyerName?: string | null;
  itemCode: string;
  description: string;
  itemStage: string;
  itemType: string;
  // Core-owned classification: the subgroup filters evaluate an item's
  // attributes and tag it. The API has always returned these; nothing in
  // the portal was reading them, so the tagging was invisible.
  yarnGroup: string;
  yarnSubGroup: string;
  yarnSubGroups: string[];
  uom: string;
  hsCode: string | null;
  hsCodeDesc: string | null;
  isActive: boolean;
  isTraceable: boolean;
  isSpecialItem: boolean;
  isImported: boolean;
  // Which of the four source variants (see item-detail-panel.ts's
  // SourceVariant/sourceOptions) this item already is — used to preselect
  // the matching "Add source" pill rather than showing none picked.
  isLocalItem: boolean;
  isImportItem: boolean;
  isThirdPartyItem: boolean;
  isFreeOfCostItem: boolean;
  isStockItem: boolean;
  isSync: boolean;
  isContentRatioPushToErp: boolean;
  isSubassemblyKnown: boolean;
  isSubAssemblyVerified: boolean;
  leadTime: number;
  moq: number;
  eoq: number;
  minDays: number;
  maxDays: number;
  reorderLevel: number;
  safetyStockDays: number;
  recipeSeries: string | null;
  contentRecipeSeries: number | null;
  oidContentRecipeType: number | null;
  erpSourceName: string | null;
  oidErpItem: number | null;
  oidErpSource: number | null;
  mrpRefKey: number | null;
  dateModified: number | null;
  dateModifiedDisplay: string | null;
  createdAtDisplay: string | null;
  updatedAtDisplay: string | null;
  assignedOrganizations: AssignedOrganization[];
  organizationOids: number[];
  subAssemblies: SubAssembly[];
  subAssemblyCount: number;
  // Structured content breakdown — present on items opened through the
  // content-master flow, absent (or empty) on older/imported items.
  contentComponents: ContentComponentDetail[];
  // Free-form yarn attributes (color, shade, count, finish, group, content,
  // ratio, and their OID companions) — keys vary by item type, so this stays
  // a loose record rather than a fixed interface.
  metadata: Record<string, unknown>;
}

// ── Lightweight search result used by yarn/component pickers ───────────────
export interface YarnSearchResult {
  oid: number;
  itemCode: string;
  description: string;
}