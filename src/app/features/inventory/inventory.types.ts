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
  uom: string;
  isActive: boolean;
  modified: string | null;
}

export interface ItemFilters {
  itemCode?: string;
  description?: string;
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

export interface ItemDetail {
  oid: number;
  itemCode: string;
  description: string;
  itemStage: string;
  itemType: string;
  uom: string;
  hsCode: string | null;
  hsCodeDesc: string | null;
  isActive: boolean;
  isTraceable: boolean;
  isSpecialItem: boolean;
  isImported: boolean;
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