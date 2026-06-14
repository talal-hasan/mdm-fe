export type ItemStatus = 'Active' | 'PendingL2' | 'Draft';

export interface Item {
  itemCode: string;
  description: string;
  finish: string;
  group: string;
  modified: string | null;
  status: ItemStatus;
}

export interface ItemFilters {
  itemCode?: string;
  description?: string;
  finish?: string;
  group?: string;
}

export interface ItemSort {
  field: 'itemCode' | 'modified';
  dir: 'asc' | 'desc';
}

export interface ItemListQuery {
  filters: ItemFilters;
  sort: ItemSort;
  cursor?: string;
  pageSize: number;
}

export interface ItemPage {
  items: Item[];
  nextCursor: string | null;
  total: number;
}