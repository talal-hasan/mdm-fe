import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export type CmsTargetSystem = 'ORACLE' | 'DATATEX';
export type CmsSyncStatus = 'PENDING' | 'INTERFACED' | 'SYNCED' | 'FAILED' | 'APPROVED';

const SYNC_STATUS_HINTS: Record<string, string> = {
  INTERFACED: 'Sent to ERP interface table(s)',
  PENDING: 'Created in MDM only; can be interfaced to ERP',
  SYNCED: 'Available in ERP',
  FAILED: 'Failure while interfacing to ERP',
};

/** Hover text (the legend) for an ERP sync status pill or filter option --
 *  one wording for Master data and the item lists alike. */
export function cmsSyncStatusHint(status: string | null | undefined): string {
  if (!status) return 'Not yet interfaced to this ERP';
  return SYNC_STATUS_HINTS[status] ?? status;
}

export interface CmsExternalMapping {
  oid: number;
  targetSystem: CmsTargetSystem;
  syncStatus: CmsSyncStatus;
  externalId: string | null;
  externalName?: string | null;
  externalCode?: string | null;
  errorMessage?: string | null;
  lastSyncAt?: string | null;
}

export type CmsLovRequestStatus = 'PENDING_VERIFICATION' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
export type CmsLovAction = 'VERIFY' | 'APPROVE' | 'REJECT';

export interface CmsLovEntry {
  oid: number;
  name: string; // normalized from groupName/itemType/itemName/area/brand — the entity's own key field varies per type
  active: boolean;
  externalMappings: CmsExternalMapping[]; // always [] for 'group' — it doesn't sync to ERP
  // Only meaningful for the four syncable entities — 'group' has no
  // approval hierarchy (no /actions or /history route exists for it).
  currentStatus: CmsLovRequestStatus | null;
  requestedBy: string | null;
  requestorName: string | null;
  // Whether the value may be pushed to each ERP right now. The backend
  // turns these off once a push has gone through, so a button driven by
  // them disappears after one successful click. null = an older response
  // without the flags.
  canInterfaceToOracle: boolean | null;
  canInterfaceToDatatex: boolean | null;
}

export interface CmsLovHistoryEntry {
  oid: number;
  status: CmsLovRequestStatus;
  comments: string | null;
  performedBy: string | null;
  /** Display name of whoever acted; performedBy is their username. */
  performedByName?: string | null;
  performedAt: string | null;
}

// One entry per CMS LOV entity. 'group' is intentionally excluded from
// syncing — its API has no /interface/oracle or /interface/datatex routes
// at all (groups are MDM-internal classification only, never pushed to ERP).
export type CmsLovEntityKey = 'group' | 'itemType' | 'itemName' | 'area' | 'brand';

interface EntityDef {
  path: string; // e.g. 'chemical-group'
  nameField: string; // the field holding the display value in both request and response bodies
  syncable: boolean;
  // Whether the endpoint accepts name/active/syncStatus query filters.
  // chemical-group takes no parameters at all.
  filterable: boolean;
  // How the endpoint expresses sorting: Spring Pageable ('sort=field,dir')
  // versus explicit sortBy/sortDirection params. Sending the wrong pair is
  // silently ignored, which looks like "sorting is broken".
  sortStyle: 'none' | 'pageable' | 'explicit';
}

const ENTITIES: Record<CmsLovEntityKey, EntityDef> = {
  group: { path: 'chemical-group', nameField: 'groupName', syncable: false, filterable: false, sortStyle: 'none' },
  itemType: { path: 'chemical-item-type', nameField: 'itemType', syncable: true, filterable: true, sortStyle: 'pageable' },
  itemName: { path: 'chemical-item-name', nameField: 'itemName', syncable: true, filterable: true, sortStyle: 'pageable' },
  area: { path: 'chemical-area', nameField: 'area', syncable: true, filterable: true, sortStyle: 'explicit' },
  brand: { path: 'brand', nameField: 'brand', syncable: true, filterable: true, sortStyle: 'explicit' },
};

/** Search / filter / sort for a LOV list. All optional. */
export interface CmsLovQuery {
  name?: string;
  active?: boolean;
  syncStatus?: 'PENDING' | 'INTERFACED' | 'SYNCED' | 'FAILED';
  requestStatus?: CmsLovRequestStatus;
  sortDirection?: 'asc' | 'desc';
}

export interface CmsSupplierOption {
  oid: number;
  name: string;
}

export interface CmsItemBuyerOption {
  oid: number;
  name: string;
  employeeCode: string;
}

interface ApiPage<T> {
  content: T[];
  totalPages: number;
  last: boolean;
}

export interface CmsOrganization {
  oid: number;
  code: string;
  name: string;
}

export interface CmsLovPage {
  items: CmsLovEntry[];
  totalElements: number;
  last: boolean;
}

@Injectable({ providedIn: 'root' })
export class CmsLov {
  private readonly http = inject(HttpClient);

  isSyncable(key: CmsLovEntityKey): boolean {
    return ENTITIES[key].syncable;
  }

  // Confirmed real endpoint: GET /cms/organization, page/size Pageable,
  // 27 total orgs — one page of 100 covers everything. Replaces the
  // earlier hardcoded placeholder org list (oid 1/12/22 with fake names).
  async listOrganizations(): Promise<CmsOrganization[]> {
    const res = await firstValueFrom(
      this.http.get<unknown>(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/organization`, {
        params: { page: '0', size: '100' },
      }),
    );
    const rows: Record<string, unknown>[] = Array.isArray(res)
      ? (res as Record<string, unknown>[])
      : Array.isArray((res as { content?: unknown })?.content)
        ? (res as { content: Record<string, unknown>[] }).content
        : [];
    return rows.map((r) => ({
      oid: Number(r['oid']),
      code: String(r['code'] ?? ''),
      name: String(r['name'] ?? ''),
    }));
  }

  // Item creation must send the ERP-side externalId (per the confirmed
  // real /interface response — the LOV's own `oid` is only our internal
  // MDM id, not what Oracle/Datatex actually knows the value as). Prefers
  // a SYNCED mapping's externalId; if the entry hasn't been synced to any
  // target system yet, there's no valid externalId to send — falls back to
  // the oid as a last resort, but this is a genuine data gap (the LOV
  // entry needs to be synced from Master Data before it can safely be
  // used in an item), not a normal case.
  resolveExternalId(entry: CmsLovEntry): string {
    const synced = entry.externalMappings.find((m) => m.syncStatus === 'SYNCED' && m.externalId);
    if (synced?.externalId) return synced.externalId;
    const any = entry.externalMappings.find((m) => m.externalId);
    if (any?.externalId) return any.externalId;
    return String(entry.oid);
  }

  /** Which query controls make sense for an entity — the UI hides the rest
   *  rather than showing filters the endpoint ignores. */
  supports(key: CmsLovEntityKey): { filter: boolean; sort: boolean; sync: boolean } {
    const def = ENTITIES[key];
    return { filter: def.filterable, sort: def.sortStyle !== 'none', sync: def.syncable };
  }

  async listPage(key: CmsLovEntityKey, page: number, size: number, query: CmsLovQuery = {}): Promise<CmsLovPage> {
    const def = ENTITIES[key];
    const params: Record<string, string> = { page: String(page), size: String(size) };

    if (def.filterable) {
      // The name filter is named after the entity's own field — `itemType`,
      // `itemName`, `area`, `brand` — not a generic `search`.
      const name = query.name?.trim();
      if (name) params[def.nameField] = name;
      if (query.active != null) params['active'] = String(query.active);
      if (query.syncStatus && def.syncable) params['syncStatus'] = query.syncStatus;
      // requestStatus (approval hierarchy stage) — the endpoints for the
      // four syncable entities all take it; 'group' has no approval
      // hierarchy (its own filterable=false already excludes it here).
      if (query.requestStatus && def.syncable) params['requestStatus'] = query.requestStatus;
    }

    if (query.sortDirection && def.sortStyle === 'explicit') {
      params['sortBy'] = def.nameField;
      params['sortDirection'] = query.sortDirection;
    } else if (query.sortDirection && def.sortStyle === 'pageable') {
      params['sort'] = `${def.nameField},${query.sortDirection}`;
    }

    const res = await firstValueFrom(
      this.http.get<unknown>(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/${def.path}`, { params }),
    );
    // Confirmed via real data: chemical-item-name/chemical-item-type are
    // genuinely paginated (page/size honored, {content, totalElements,
    // last,...} returned) — up to 1871 rows for item-name. group/area/
    // brand were seen returning a flat array regardless of these params
    // (may ignore them entirely and return everything in one response).
    // Handle both: a flat array is treated as a single, complete "page".
    if (Array.isArray(res)) {
      const rows = res as Record<string, unknown>[];
      return { items: rows.map((r) => this.toEntry(r, def.nameField)), totalElements: rows.length, last: true };
    }
    const paged = res as { content?: Record<string, unknown>[]; totalElements?: number; last?: boolean };
    const rows = Array.isArray(paged?.content) ? paged.content : [];
    return {
      items: rows.map((r) => this.toEntry(r, def.nameField)),
      totalElements: paged?.totalElements ?? rows.length,
      last: paged?.last ?? true,
    };
  }

  private toEntry(row: Record<string, unknown>, nameField: string): CmsLovEntry {
    return {
      oid: Number(row['oid']),
      name: String(row[nameField] ?? ''),
      active: row['active'] !== false,
      externalMappings: ((row['externalMappings'] as CmsExternalMapping[] | undefined) ?? []) as CmsExternalMapping[],
      currentStatus: (row['currentStatus'] as CmsLovRequestStatus | undefined) ?? null,
      requestedBy: (row['requestedBy'] as string | undefined) ?? null,
      requestorName: (row['requestorName'] as string | undefined) ?? null,
      canInterfaceToOracle: typeof row['canInterfaceToOracle'] === 'boolean' ? row['canInterfaceToOracle'] : null,
      canInterfaceToDatatex: typeof row['canInterfaceToDatatex'] === 'boolean' ? row['canInterfaceToDatatex'] : null,
    };
  }

  async create(key: CmsLovEntityKey, name: string, comments?: string): Promise<CmsLovEntry> {
    const def = ENTITIES[key];
    const body: Record<string, unknown> = { [def.nameField]: name, active: true };
    if (comments) body['comments'] = comments;
    const url = `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/${def.path}`;

    // TEMP DEBUG: creation is failing with no visible reason — print
    // exactly what's sent and, on failure, the server's actual response.
    console.groupCollapsed('%c[CmsLov] create() request', 'color:#0af;font-weight:bold');
    console.log('URL:', url);
    console.log('Body:', body);
    console.groupEnd();

    try {
      const res = await firstValueFrom(this.http.post<Record<string, unknown>>(url, body));
      return this.toEntry(res, def.nameField);
    } catch (err) {
      console.error('[CmsLov] create() failed:', err);
      throw err;
    }
  }

  /** 'group' has no /actions route — its TABS entry is already excluded
   *  from the master-data screen that would call this. */
  async performAction(key: CmsLovEntityKey, oid: number, action: CmsLovAction, comments?: string): Promise<void> {
    const def = ENTITIES[key];
    const body: Record<string, unknown> = { action };
    if (comments) body['comments'] = comments;
    await firstValueFrom(
      this.http.post(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/${def.path}/${oid}/actions`, body),
    );
  }

  async history(key: CmsLovEntityKey, oid: number): Promise<CmsLovHistoryEntry[]> {
    const def = ENTITIES[key];
    const res = await firstValueFrom(
      this.http.get<CmsLovHistoryEntry[]>(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/${def.path}/${oid}/history`),
    );
    return res ?? [];
  }

  async syncTo(key: CmsLovEntityKey, oid: number, target: CmsTargetSystem): Promise<void> {
    const def = ENTITIES[key];
    if (!def.syncable) throw new Error(`${key} does not sync to ERP`);
    const route = target === 'ORACLE' ? 'oracle' : 'datatex';
    await firstValueFrom(
      this.http.post(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/${def.path}/${oid}/interface/${route}`, null),
    );
  }

  // Plain reference lookups — not master-data-manageable (no create/sync
  // endpoints exist for either in the CMS swagger), just used to populate
  // the item wizard's Supplier / Item Buyer fields.
  async listSuppliers(): Promise<CmsSupplierOption[]> {
    const res = await firstValueFrom(
      this.http.get<ApiPage<{ oid: number; name: string }>>(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/supplier`, {
        params: { page: '0', size: '200' },
      }),
    );
    return (res.content ?? []).map((s) => ({ oid: s.oid, name: s.name }));
  }

  async listItemBuyers(): Promise<CmsItemBuyerOption[]> {
    const res = await firstValueFrom(
      this.http.get<ApiPage<{ oid: number; name: string; employeeCode: string }>>(
        `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/item-buyer`,
        { params: { page: '0', size: '200' } },
      ),
    );
    return (res.content ?? []).map((b) => ({ oid: b.oid, name: b.name, employeeCode: b.employeeCode }));
  }
}
