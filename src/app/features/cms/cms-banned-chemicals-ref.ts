import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface CmsApplicableArea {
  oid: number;
  areaName: string;
}

export interface CmsStandard {
  oid: number;
  standardName: string;
  standardCode: string;
  active: boolean;
  applicableAreaOid: number;
  applicableAreaName: string;
}

export interface CmsStandardVersion {
  oid: number;
  versionName: string;
  effectiveDate: string; // date-time
  expiryDate: string; // date-time
  comments: string;
  active: boolean;
  standardOid: number;
  standardName: string;
  standardCode: string;
}

export interface CmsStandardVersionAttachment {
  oid: number;
  fileName: string;
  contentType: string;
  fileSize: number;
  uploadedAt: string;
}

export interface CmsApplicableAreaPayload {
  areaName: string;
}

export interface CmsStandardPayload {
  standardName: string;
  standardCode: string;
  active: boolean;
  applicableAreaOid: number;
}

export interface CmsStandardVersionPayload {
  versionName: string;
  effectiveDate: string; // YYYY-MM-DD
  expiryDate: string; // YYYY-MM-DD
  comments: string;
  active: boolean;
  standardOid: number;
}

interface ApiPage<T> {
  content: T[];
  totalElements: number;
  last: boolean;
}

function toPage<T>(res: unknown): { items: T[]; totalElements: number; last: boolean } {
  // Same defensive handling used throughout the CMS module — some list
  // endpoints return a flat array, some a paged {content:[...]} wrapper.
  if (Array.isArray(res)) {
    const items = res as T[];
    return { items, totalElements: items.length, last: true };
  }
  const page = res as ApiPage<T> | undefined;
  return { items: page?.content ?? [], totalElements: page?.totalElements ?? 0, last: page?.last ?? true };
}

@Injectable({ providedIn: 'root' })
export class CmsBannedChemicalsRef {
  private readonly http = inject(HttpClient);
  private readonly root = `${environment.cmsApiBaseUrl}/mdm/api/v1/cms`;

  // ── Applicable Area ─────────────────────────────────────────────────
  async listApplicableAreas(page: number, size: number) {
    const res = await firstValueFrom(
      this.http.get<unknown>(`${this.root}/applicable-area`, { params: { page: String(page), size: String(size) } }),
    );
    return toPage<CmsApplicableArea>(res);
  }

  async createApplicableArea(payload: CmsApplicableAreaPayload): Promise<CmsApplicableArea> {
    return firstValueFrom(this.http.post<CmsApplicableArea>(`${this.root}/applicable-area`, payload));
  }

  async updateApplicableArea(oid: number, payload: CmsApplicableAreaPayload): Promise<CmsApplicableArea> {
    return firstValueFrom(this.http.put<CmsApplicableArea>(`${this.root}/applicable-area/${oid}`, payload));
  }

  async deleteApplicableArea(oid: number): Promise<void> {
    await firstValueFrom(this.http.delete<void>(`${this.root}/applicable-area/${oid}`));
  }

  // ── Standard ─────────────────────────────────────────────────────────
  async listStandards(page: number, size: number) {
    const res = await firstValueFrom(
      this.http.get<unknown>(`${this.root}/standard`, { params: { page: String(page), size: String(size) } }),
    );
    return toPage<CmsStandard>(res);
  }

  async createStandard(payload: CmsStandardPayload): Promise<CmsStandard> {
    return firstValueFrom(this.http.post<CmsStandard>(`${this.root}/standard`, payload));
  }

  async updateStandard(oid: number, payload: CmsStandardPayload): Promise<CmsStandard> {
    return firstValueFrom(this.http.put<CmsStandard>(`${this.root}/standard/${oid}`, payload));
  }

  async deleteStandard(oid: number): Promise<void> {
    await firstValueFrom(this.http.delete<void>(`${this.root}/standard/${oid}`));
  }

  // ── Standard Version ─────────────────────────────────────────────────
  async listStandardVersions(page: number, size: number) {
    const res = await firstValueFrom(
      this.http.get<unknown>(`${this.root}/standard-version`, { params: { page: String(page), size: String(size) } }),
    );
    return toPage<CmsStandardVersion>(res);
  }

  // Multipart — files are optional (per confirmed requirement: attachment
  // is nice-to-have, not mandatory). Same 'request' JSON blob + 'files'
  // parts pattern already established for CMS item creation.
  async createStandardVersion(payload: CmsStandardVersionPayload, files: File[]): Promise<CmsStandardVersion> {
    const form = new FormData();
    for (const f of files) form.append('files', f, f.name);
    form.append('request', new Blob([JSON.stringify(payload)], { type: 'application/json' }));
    return firstValueFrom(this.http.post<CmsStandardVersion>(`${this.root}/standard-version`, form));
  }

  // PUT is JSON-only — confirmed no way to add/change attachments after
  // creation, only at creation time via the multipart POST above.
  async updateStandardVersion(oid: number, payload: CmsStandardVersionPayload): Promise<CmsStandardVersion> {
    return firstValueFrom(this.http.put<CmsStandardVersion>(`${this.root}/standard-version/${oid}`, payload));
  }

  async deleteStandardVersion(oid: number): Promise<void> {
    await firstValueFrom(this.http.delete<void>(`${this.root}/standard-version/${oid}`));
  }

  async listStandardVersionAttachments(oid: number): Promise<CmsStandardVersionAttachment[]> {
    return firstValueFrom(
      this.http.get<CmsStandardVersionAttachment[]>(`${this.root}/standard-version/${oid}/attachments`),
    );
  }
}
