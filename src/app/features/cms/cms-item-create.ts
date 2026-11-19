import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export type CmsSource = 'LC' | 'IM';

// Confirmed via real testing: these fields want the oid, matching what the
// field names ("oid*") literally say — not the display value.
export interface CmsPreviewSelections {
  oidGroup: string;
  oidItemType: string; // Select Functional Use -> chemical-item-type
  oidItemName: string; // Select Item Name -> chemical-item-name
  oidMake: string; // Manufacturer -> brand
  chemicalSource: CmsSource;
}

export interface CmsDocument {
  // MSDS/TDS from their own dedicated steps, or any category the server's
  // /document-types enum offers on the Supportive Documents step (e.g.
  // ECO_PASSPORT, BLUESIGN_CERTIFICATE) — open-ended, not a fixed union.
  documentType: string;
  documentName: string;
  issueDate: string; // YYYY-MM-DD
  expiryDate: string; // YYYY-MM-DD
  active: boolean;
  file: File;
}

/** A document category for display: ECO_PASSPORT -> Eco Passport. */
export function cmsDocTypeLabel(type: string): string {
  return type
    .toLowerCase()
    .split('_')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

/** Files a CMS document may be: the picker's accept list and the
 *  extension check behind it, since a picker's list is only a hint. EML is
 *  for supplier correspondence saved straight out of the mail client. */
export const CMS_DOC_ACCEPT =
  '.pdf,.csv,.xlsx,.eml,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,message/rfc822';
export const CMS_DOC_EXTENSIONS = ['pdf', 'csv', 'xlsx', 'eml'];

export interface CmsCreatePayload {
  itemCode: string;
  description: string;
  uom: string;
  chemicalSource: CmsSource;
  comments?: string;
  supplierOid: number | null;
  traceable: boolean;
  organizationOids: number[];
  // Raw labels alongside their oids — the backend wants both string forms
  // (oidX) and the display text (x) in the same flat attributes bag, per
  // the confirmed request body.
  oidGroup: string;
  oidArea: string;
  area: string;
  oidMake: string;
  make: string;
  oidItemType: string;
  itemType: string;
  oidItemName: string;
  itemName: string;
  oidItemBuyer: string;
  itemBuyer: string;
  hsCode: string;
  // Sent under "hsDesc" — the backend's actual attribute key, confirmed
  // against the real payload contract (not "hsCodeDescription").
  hsDesc: string;
  documents: CmsDocument[];
}

@Injectable({ providedIn: 'root' })
export class CmsItemCreate {
  private readonly http = inject(HttpClient);

  // Flat {hsCode, hsDesc} rows — a code can repeat with different
  // descriptions, so the wizard groups this client-side.
  async fetchHsCodes(): Promise<{ hsCode: string; hsDesc: string }[]> {
    const res = await firstValueFrom(
      this.http.get<{ hsCode: string; hsDesc: string }[]>(
        `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/hs-codes`,
      ),
    );
    return res ?? [];
  }

  // Supportive Documents' category select offers whatever this returns,
  // minus MSDS/TDS (those already have their own dedicated wizard step).
  async documentTypes(): Promise<string[]> {
    const res = await firstValueFrom(
      this.http.get<string[]>(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/document-types`),
    );
    return res ?? [];
  }

  async previewItemCode(sel: CmsPreviewSelections): Promise<string> {
    const res = await firstValueFrom(
      this.http.post<{ itemCode: string }>(
        `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/generate-item-code`,
        sel,
      ),
    );
    return res.itemCode ?? '';
  }

  async previewDescription(sel: CmsPreviewSelections): Promise<string> {
    const res = await firstValueFrom(
      this.http.post<{ description: string }>(
        `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item/generate-description`,
        sel,
      ),
    );
    return res.description ?? '';
  }

  // Builds the exact multipart shape confirmed against a real request:
  // a `request` part (JSON-stringified, application/json) plus one `files`
  // part per document, appended in the same order as `documents[]`.
  async create(payload: CmsCreatePayload): Promise<Record<string, unknown>> {
    const inventoryItem = {
      itemCode: payload.itemCode,
      description: payload.description,
      uom: payload.uom,
      chemicalSource: payload.chemicalSource,
      comments: payload.comments ?? '',
      attributes: {
        oidArea: payload.oidArea,
        area: payload.area,
        oidMake: payload.oidMake,
        make: payload.make,
        oidItemType: payload.oidItemType,
        itemType: payload.itemType,
        oidItemName: payload.oidItemName,
        itemName: payload.itemName,
        oidGroup: payload.oidGroup,
        oidItemBuyer: payload.oidItemBuyer,
        itemBuyer: payload.itemBuyer,
        hsCode: payload.hsCode,
        hsDesc: payload.hsDesc,
      },
      organizationOids: payload.organizationOids,
      traceable: payload.traceable,
      // Supplier is optional. An absent supplier omits the key entirely
      // rather than sending null — the backend treats a present-but-null
      // supplierOid differently from an unset one.
      ...(payload.supplierOid != null ? { supplierOid: payload.supplierOid } : {}),
    };

    const documents = payload.documents.map((d) => ({
      documentType: d.documentType,
      documentName: d.documentName,
      issueDate: d.issueDate,
      expiryDate: d.expiryDate,
      active: d.active,
    }));

    const requestJson = JSON.stringify({ inventoryItem, documents });

    // TEMP DEBUG: print exactly what's being sent, since creation is
    // currently failing and there's no visibility into the actual payload.
    console.groupCollapsed('%c[CmsItemCreate] create() request', 'color:#0af;font-weight:bold');
    console.log('URL:', `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item`);
    console.log('inventoryItem + documents (JSON):', requestJson);
    console.log('inventoryItem + documents (object):', { inventoryItem, documents });
    console.log(
      'files:',
      payload.documents.map((d) => ({ name: d.file.name, type: d.file.type, size: d.file.size })),
    );
    console.groupEnd();

    const form = new FormData();
    for (const d of payload.documents) {
      form.append('files', d.file, d.file.name);
    }
    form.append('request', new Blob([requestJson], { type: 'application/json' }));

    try {
      return await firstValueFrom(
        this.http.post<Record<string, unknown>>(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/inventory-item`, form),
      );
    } catch (err) {
      // TEMP DEBUG: also print the server's actual error response, not
      // just a generic failure — this is usually where the real reason
      // ("field X required", validation error, etc.) shows up.
      console.error('[CmsItemCreate] create() failed:', err);
      throw err;
    }
  }

  // Fans a LC/IM ("both") submission out into two separate creates — the
  // backend's chemicalSource enum only accepts LC or IM individually, per
  // ChemicalItemPreviewRequest. Item codes/descriptions must each be
  // regenerated per source since the code embeds the source suffix
  // (".LC"/".IM") and the two resulting items are otherwise identical.
  async createBoth(
    base: Omit<CmsCreatePayload, 'chemicalSource' | 'itemCode' | 'description'>,
    codes: { LC: { itemCode: string; description: string }; IM: { itemCode: string; description: string } },
  ): Promise<{ lc: Record<string, unknown>; im: Record<string, unknown> }> {
    const lc = await this.create({ ...base, chemicalSource: 'LC', ...codes.LC });
    const im = await this.create({ ...base, chemicalSource: 'IM', ...codes.IM });
    return { lc, im };
  }
}
