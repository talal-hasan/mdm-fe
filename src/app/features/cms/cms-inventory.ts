import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { CmsExternalMapping, CmsSyncStatus } from './cms-lov';
import { CmsWorkflowStatus, CmsZdhcLevel } from './cms-item-workflow';

/** Authoritative per-target "can the user press Sync now" state from the
 *  backend — computed server-side from whatever mix of per-org/per-business
 *  -unit readiness actually gates that target, which the org list's own
 *  per-row `syncStatus` does not reliably reflect (e.g. every attached org
 *  can already show INTERFACED/SYNCED — because that field tracks Oracle —
 *  while Datatex is still genuinely PENDING at the business-unit level).
 *  Prefer this over any client-side inference from syncStatus. */
export interface CmsInterfaceActionState {
  visible: boolean;
  enabled: boolean;
  blockedReason?: string | null;
  pendingOrganizationCount?: number;
  pendingBusinessUnits?: string[];
}

export interface CmsInterfaceActions {
  oracle: CmsInterfaceActionState;
  datatex: CmsInterfaceActionState;
}

export interface CmsInventoryItem {
  oid: number;
  itemCode: string;
  description: string;
  uom: string;
  active: boolean;
  groupType: 'DYES' | 'CHEMICALS';
  sourceSystem: string;
  supplierOid: number | null;
  supplierName: string | null;
  zdhcLevel: CmsZdhcLevel | null;
  currentStatus: CmsWorkflowStatus | null;
  /** When currentStatus was set. Not sent by every backend build yet. */
  currentStatusCreatedAt?: string | null;
  requestorName: string | null;
  attributes: Record<string, string>;
  organizationOids: number[];
  externalMappings: CmsExternalMapping[];
  interfaceActions?: CmsInterfaceActions;
  createdAt: string;
  updatedAt: string;
}

/**
 * Server-side filters supported by GET /cms/inventory-item. Every field is
 * optional; only the ones that are set are sent, so an empty query is the
 * same plain page request as before.
 */
export interface CmsInventoryQuery {
  itemCode?: string;
  description?: string;
  supplierName?: string;
  itemType?: string;
  make?: string;
  status?: CmsWorkflowStatus[];
  syncStatus?: 'PENDING' | 'INTERFACED' | 'SYNCED' | 'FAILED';
  targetSystem?: 'ORACLE' | 'DATATEX';
  active?: boolean;
  sortBy?: string;
  sortDirection?: 'asc' | 'desc';
}

/**
 * Column filters the API has no parameter for, so they are applied in the
 * browser to each page fetched (see CmsInventoryListStore). Never sent.
 * Dates are YYYY-MM-DD, as an <input type="date"> gives them.
 */
export interface CmsInventoryClientFilter {
  /** 'NONE' finds items with no level set yet. */
  zdhcLevel?: CmsZdhcLevel | 'NONE';
  modifiedOn?: string;
  statusUpdatedOn?: string;
}

/** A timestamp's calendar day in local time, YYYY-MM-DD; null if unparseable. */
export function localDay(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export interface CmsInventoryPage {
  items: CmsInventoryItem[];
  totalElements: number;
  last: boolean;
}

export interface CmsInventoryHistoryEntry {
  oid: number;
  status: CmsWorkflowStatus | null;
  comments: string | null;
  performedBy: string | null;
  /** Display name of whoever acted; performedBy is their username. */
  performedByName?: string | null;
  performedAt: string | null;
}

export interface CmsInventoryDocument {
  oid: number;
  documentType: string;
  documentName: string;
  contentType: string | null;
  fileSize: number | null;
  issueDate: string | null;
  expiryDate: string | null;
  active: boolean;
  uploadedBy: string | null;
  uploadedAt: string | null;
}

/**
 * One organization attached to an item, as returned by
 * GET/POST /inventory-item/{oid}/organizations.
 *
 * Note the two oids: `oid` identifies the attachment row, `organizationOid`
 * the organization itself — it is the latter that is sent when attaching.
 */
export interface CmsItemOrganization {
  oid: number;
  organizationOid: number;
  organizationName: string | null;
  organizationCode: string | null;
  oracleOrganizationId: number | null;
  syncStatus: CmsSyncStatus | null;
  lastSyncAt: string | null;
  errorMessage: string | null;
}

/** An organization is settled once the ERP has it; before that it is still
 *  ours to push. Used both to badge a row and to gate its sync action. */
export function isOrgSettled(status: CmsSyncStatus | null): boolean {
  return status === 'SYNCED' || status === 'INTERFACED' || status === 'APPROVED';
}

/** The list's filters and sort as query parameters -- shared by the paged
 *  list and the CSV export, which accept the same set. Text filters are
 *  trimmed and dropped when blank; `status` repeats per its array schema. */
function queryParams(query: CmsInventoryQuery): HttpParams {
  let params = new HttpParams();
  for (const key of ['itemCode', 'description', 'supplierName', 'itemType', 'make'] as const) {
    const v = query[key]?.trim();
    if (v) params = params.set(key, v);
  }
  if (query.syncStatus) params = params.set('syncStatus', query.syncStatus);
  if (query.targetSystem) params = params.set('targetSystem', query.targetSystem);
  if (query.active != null) params = params.set('active', String(query.active));
  if (query.sortBy) params = params.set('sortBy', query.sortBy);
  if (query.sortDirection) params = params.set('sortDirection', query.sortDirection);
  for (const s of query.status ?? []) params = params.append('status', s);
  return params;
}

/** The file name in a Content-Disposition header (filename* or filename), or null. */
function fileNameFrom(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*[^']*''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through to the plain form */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : null;
}

@Injectable({ providedIn: 'root' })
export class CmsInventory {
  private readonly http = inject(HttpClient);

  // ASSUMPTION, per your confirmation: "not currently synced will be as
  // syncStatus: PENDING" — so an item counts as "in inventory" once ANY
  // externalMappings[] entry is SYNCED, and "requested" otherwise (empty
  // array, or every mapping still PENDING/INTERFACED/FAILED).
  isSynced(item: CmsInventoryItem): boolean {
    return item.externalMappings.some((m) => m.syncStatus === 'SYNCED');
  }

  /** Real server-side page. Search, filtering and sorting are all done by
   * the API (see CmsInventoryQuery) — the only thing still filtered in the
   * browser is the synced/unsynced split, which the API cannot express as
   * a negative. `status` repeats as a multi-value param, per its array
   * schema. */
  async fetchPage(pageNumber: number, pageSize: number, query: CmsInventoryQuery = {}): Promise<CmsInventoryPage> {
    const params = queryParams(query)
      .set('pageNumber', String(pageNumber))
      .set('pageSize', String(pageSize));

    const res = await firstValueFrom(
      this.http.get<{ content: CmsInventoryItem[]; totalElements: number; last: boolean }>(
        `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item`,
        { params },
      ),
    );
    return { items: res.content ?? [], totalElements: res.totalElements ?? 0, last: res.last ?? true };
  }

  /**
   * The whole filtered list as CSV, from GET /inventory-item/export. It
   * takes the same filters and sort as the list (no paging), so the file
   * holds every match, not just the rows loaded on screen. The file name
   * comes from the server's Content-Disposition when the browser is
   * allowed to read it (it must be in Access-Control-Expose-Headers).
   */
  async exportCsv(query: CmsInventoryQuery = {}): Promise<{ blob: Blob; fileName: string | null }> {
    const res = await firstValueFrom(
      this.http.get(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/export`, {
        params: queryParams(query),
        responseType: 'blob',
        observe: 'response',
      }),
    );
    return { blob: res.body ?? new Blob([], { type: 'text/csv' }), fileName: fileNameFrom(res.headers.get('Content-Disposition')) };
  }

  async getByOid(oid: number): Promise<CmsInventoryItem> {
    return firstValueFrom(
      this.http.get<CmsInventoryItem>(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}`),
    );
  }

  async history(oid: number): Promise<CmsInventoryHistoryEntry[]> {
    const res = await firstValueFrom(
      this.http.get<CmsInventoryHistoryEntry[]>(
        `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}/history`,
      ),
    );
    return res ?? [];
  }

  async listDocuments(oid: number): Promise<CmsInventoryDocument[]> {
    const res = await firstValueFrom(
      this.http.get<CmsInventoryDocument[]>(
        `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}/documents`,
      ),
    );
    return res ?? [];
  }

  async getDocumentContent(oid: number, documentOid: number): Promise<Blob> {
    return firstValueFrom(
      this.http.get(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}/documents/${documentOid}/content`, {
        responseType: 'blob',
      }),
    );
  }

  /** Adds one document to an existing item: the file as a multipart `file`
   *  part, its category and name as query parameters. */
  async uploadDocument(oid: number, file: File, documentType: string): Promise<CmsInventoryDocument> {
    const form = new FormData();
    form.append('file', file, file.name);
    const params = new HttpParams()
      .set('documentType', documentType)
      .set('documentName', file.name)
      .set('active', 'true');
    return firstValueFrom(
      this.http.post<CmsInventoryDocument>(
        `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}/documents`,
        form,
        { params },
      ),
    );
  }

  /** Organizations currently attached to an item, with their per-org sync
   *  state — richer than the bare `organizationOids` on the item itself. */
  async listOrganizations(oid: number): Promise<CmsItemOrganization[]> {
    const res = await firstValueFrom(
      this.http.get<CmsItemOrganization[]>(
        `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}/organizations`,
      ),
    );
    return res ?? [];
  }

  /** Attaches organizations to an item. The endpoint answers with the item's
   *  full organization list, so the caller can use it directly. */
  async addOrganizations(oid: number, organizationOids: number[]): Promise<CmsItemOrganization[]> {
    const res = await firstValueFrom(
      this.http.post<CmsItemOrganization[]>(
        `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}/organizations`,
        { organizationOids },
      ),
    );
    return res ?? [];
  }

  async syncToOracle(oid: number): Promise<void> {
    await firstValueFrom(
      this.http.post(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}/interface/oracle`, null),
    );
  }

  async syncToDatatex(oid: number): Promise<void> {
    await firstValueFrom(
      this.http.post(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}/interface/datatex`, null),
    );
  }
}
