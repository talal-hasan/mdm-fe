import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

/**
 * The Oracle import and push-to-ERP endpoints under /core/imports.
 *
 * These are the only calls in the app that reach outward rather than just
 * reading MDM's own tables, so every one of them is deliberately behind a
 * user action with a confirmation step — nothing here runs on a timer, on
 * page load, or as a side effect of anything else.
 *
 * All of them answer with ApiResponseString: the useful part is `data`,
 * which carries the service's own summary of what it did.
 */

interface ApiResponseString {
  status: string;
  code: number;
  message: string;
  data: string | null;
}

/** Master-data segments that can be pulled from Oracle, keyed by the
 *  master-data entity they back. The path segment is the endpoint's own
 *  name under /core/imports. */
export const IMPORT_PATHS: Record<string, string> = {
  count: 'count',
  countType: 'count-type',
  process: 'process',
  color: 'color',
  shade: 'shade',
  content: 'content',
  ratio: 'ratio',
};

/**
 * The Oracle import behind each item-wizard LOV, keyed by the wizard's own
 * lov key. A value added or approved in Oracle only reaches the LOV
 * endpoints the wizard reads once it has been imported into MDM's tables,
 * so a field's refresh imports first and reloads second. LOVs with no
 * import endpoint (uom, finish, source, recipeType) aren't listed — their
 * refresh is a plain reload.
 */
export const LOV_IMPORT_PATHS: Record<string, string> = {
  count: 'count',
  countType: 'count-type',
  process: 'process',
  color: 'color',
  shade: 'shade',
  group: 'yarn-group',
  buyer: 'item-buyer',
  shadeTag: 'item-attribute',
  nature: 'item-attribute',
  specialTreatment: 'item-attribute',
  strength: 'item-attribute',
  claim: 'item-attribute',
  content: 'content',
};

@Injectable({ providedIn: 'root' })
export class ErpSync {
  private readonly http = inject(HttpClient);

  // One import per segment at a time. Several fields share a segment (the
  // five item-attribute fields), so refreshing them together, or clicking
  // one twice, joins the import already running instead of starting
  // another against Oracle.
  private readonly inFlight = new Map<string, Promise<string>>();

  /**
   * Pushes approved local inventory items to Oracle.
   *
   * With no oids the endpoint syncs every pending approved item that still
   * needs sending — which is the useful shape here, because approval
   * already triggers a sync on its own. This is the retry for the ones
   * that did not make it, not the normal route to ERP.
   */
  async pushApprovedItems(oids: number[] = []): Promise<string> {
    return this.post('/mdm/api/v1/core/imports/inventory-items/sync', oids);
  }

  /** Pulls one master-data segment from Oracle into the local tables. */
  async importSegment(pathSegment: string): Promise<string> {
    const running = this.inFlight.get(pathSegment);
    if (running) return running;
    const p = this.post(`/mdm/api/v1/core/imports/${pathSegment}`, null).finally(() =>
      this.inFlight.delete(pathSegment),
    );
    this.inFlight.set(pathSegment, p);
    return p;
  }

  private async post(path: string, body: unknown): Promise<string> {
    let res: ApiResponseString;
    try {
      res = await firstValueFrom(this.http.post<ApiResponseString>(`${environment.apiBaseUrl}${path}`, body));
    } catch (err) {
      if (err instanceof HttpErrorResponse) {
        const b = err.error as Partial<ApiResponseString> | undefined;
        throw new Error(b?.message || err.message || 'The request failed.');
      }
      throw err;
    }
    if (res.status !== 'SUCCESS') {
      throw new Error(res.message || 'The request failed.');
    }
    return res.data || res.message || 'Done.';
  }
}
