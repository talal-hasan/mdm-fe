import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

/** Which mapping table: Count -> count-mappings, Count Type -> count-type-mappings. */
export type YarnMappingKind = 'count' | 'countType';

export interface YarnMapping {
  oid: number;
  formType: string;
  oidYarnGroup: string;
  yarnGroupName: string | null;
  /** Count mappings. */
  oidYarnCount?: string;
  countName?: string;
  /** Count Type mappings. */
  oidCountType?: string;
  countType?: string;
  createdAt: string | null;
  updatedAt: string | null;
}

/** `formType` is the code from /inventory-items/form-types (RAW_WHITE, ...),
 *  never the display title. Exactly one of oidYarnCount / oidCountType is
 *  used, matching the kind. */
export interface YarnMappingBody {
  formType: string;
  oidYarnGroup: string;
  oidYarnCount?: string;
  oidCountType?: string;
}

export interface YarnMappingSearch {
  formType?: string;
  oidYarnGroup?: string;
  search?: string;
  pageNumber?: number;
  pageSize?: number;
}

interface Envelope<T> {
  code: number;
  status: string;
  message: string;
  data: T;
}

interface Paged<T> {
  content: T[];
  totalElements: number;
  totalPages: number;
}

const BASE = '/mdm/api/v1/core/oracle/yarn';

/**
 * Oracle yarn Count / Count Type -> (formType, yarn group) mappings.
 * Deleting a mapping removes only the mapping, never the underlying LOV.
 * Search bodies are empty — every filter is a query param.
 */
@Injectable({ providedIn: 'root' })
export class YarnCountMapping {
  private readonly http = inject(HttpClient);

  private path(kind: YarnMappingKind): string {
    return `${environment.apiBaseUrl}${BASE}/${kind === 'count' ? 'count-mappings' : 'count-type-mappings'}`;
  }

  async search(kind: YarnMappingKind, q: YarnMappingSearch = {}): Promise<Paged<YarnMapping>> {
    const params: Record<string, string> = {
      pageNumber: String(q.pageNumber ?? 0),
      pageSize: String(q.pageSize ?? 50),
    };
    if (q.formType) params['formType'] = q.formType;
    if (q.oidYarnGroup) params['oidYarnGroup'] = q.oidYarnGroup;
    if (q.search) params['search'] = q.search;
    const res = await firstValueFrom(
      this.http.post<Envelope<Paged<YarnMapping>>>(`${this.path(kind)}/search`, null, { params }),
    );
    return res.data ?? { content: [], totalElements: 0, totalPages: 0 };
  }

  /**
   * Every active Count (or Count Type) value, unfiltered — the picker for a
   * new / edited mapping. With no formType and no oidYarnGroup the endpoint
   * returns all active values.
   */
  async listValues(kind: YarnMappingKind): Promise<{ code: string; name: string }[]> {
    const path = kind === 'count' ? 'counts' : 'count-types';
    const out: { code: string; name: string }[] = [];
    for (let page = 0; page < 20; page++) {
      const res = await firstValueFrom(
        this.http.post<Envelope<{ content: { code: string; name: string; isActive: boolean }[]; last?: boolean; isLast?: boolean }>>(
          `${environment.apiBaseUrl}${BASE}/${path}`,
          null,
          { params: { pageNumber: String(page), pageSize: '200', isActive: 'true' } },
        ),
      );
      const content = res.data?.content ?? [];
      out.push(...content.filter((c) => c.isActive !== false).map((c) => ({ code: c.code, name: c.name })));
      if ((res.data?.last ?? res.data?.isLast ?? true) || content.length === 0) break;
    }
    return out;
  }

  async create(kind: YarnMappingKind, body: YarnMappingBody): Promise<YarnMapping> {
    const res = await firstValueFrom(this.http.post<Envelope<YarnMapping>>(this.path(kind), body));
    return res.data;
  }

  async update(kind: YarnMappingKind, oid: number, body: YarnMappingBody): Promise<YarnMapping> {
    const res = await firstValueFrom(this.http.put<Envelope<YarnMapping>>(`${this.path(kind)}/${oid}`, body));
    return res.data;
  }

  async remove(kind: YarnMappingKind, oid: number): Promise<void> {
    await firstValueFrom(this.http.delete<Envelope<void>>(`${this.path(kind)}/${oid}`));
  }
}
