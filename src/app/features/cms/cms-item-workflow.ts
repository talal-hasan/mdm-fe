import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { CmsChemicalDatabaseEntry, toChemicalEntry } from './cms-chemical-database';

export type CmsZdhcLevel = 'REGISTERED' | 'UN_REGISTERED' | 'LEVEL_ONE' | 'LEVEL_TWO' | 'LEVEL_THREE';
export type CmsWorkflowAction = 'VERIFY' | 'APPROVE' | 'REJECT';
export type CmsWorkflowStatus = 'PENDING_VERIFICATION' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

export interface CmsWorkflowResult {
  inventoryItemOid: number;
  zdhcLevel: CmsZdhcLevel | null;
  previousStatus: CmsWorkflowStatus | null;
  currentStatus: CmsWorkflowStatus | null;
  comments: string | null;
  performedBy: string | null;
  performedAt: string | null;
}

@Injectable({ providedIn: 'root' })
export class CmsItemWorkflow {
  private readonly http = inject(HttpClient);

  async setZdhcLevel(oid: number, zdhcLevel: CmsZdhcLevel): Promise<void> {
    await firstValueFrom(
      this.http.patch(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}/zdhc-level`, { zdhcLevel }),
    );
  }

  // The body field is cmsDatabaseOids (InventoryItemChemicalDatabase-
  // AttachmentRequest); older builds called it chemicalDatabaseOids.
  async attachChemicalDatabases(oid: number, cmsDatabaseOids: number[]): Promise<CmsChemicalDatabaseEntry[]> {
    const rows = await firstValueFrom(
      this.http.post<Parameters<typeof toChemicalEntry>[0][]>(
        `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}/chemical-databases`,
        { cmsDatabaseOids },
      ),
    );
    return (rows ?? []).map(toChemicalEntry);
  }

  async getAttachedChemicalDatabases(oid: number): Promise<CmsChemicalDatabaseEntry[]> {
    const rows = await firstValueFrom(
      this.http.get<Parameters<typeof toChemicalEntry>[0][]>(
        `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}/chemical-databases`,
      ),
    );
    return (rows ?? []).map(toChemicalEntry);
  }

  async performAction(
    oid: number,
    action: CmsWorkflowAction,
    comments?: string,
    cmsDatabaseOids?: number[],
  ): Promise<CmsWorkflowResult> {
    const body: Record<string, unknown> = { action };
    if (comments) body['comments'] = comments;
    if (cmsDatabaseOids?.length) body['cmsDatabaseOids'] = cmsDatabaseOids;
    return firstValueFrom(
      this.http.post<CmsWorkflowResult>(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/${oid}/actions`, body),
    );
  }
}
