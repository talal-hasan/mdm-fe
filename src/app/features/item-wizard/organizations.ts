import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface Organization {
  organizationId: number;
  organizationCode: string;
  organizationName: string;
}

interface ApiOrganizationResponse {
  code: number;
  data: {
    content: Organization[];
    last: boolean;
    totalElements: number;
    totalPages: number;
  };
  status: string;
}

const MAX_PAGES = 40;
const PAGE_SIZE = 100;

@Injectable({ providedIn: 'root' })
export class Organizations {
  private readonly http = inject(HttpClient);

  // erpSource: 'oracle' (Hosiery) or 'datatex-apparel' (Apparel)
  async listByErpSource(erpSource: string): Promise<Organization[]> {
    const out: Organization[] = [];
    let page = 0;
    while (page < MAX_PAGES) {
      const res = await firstValueFrom(
        this.http.post<ApiOrganizationResponse>(
          `${environment.apiBaseUrl}/mdm/api/v1/core/organizations/by-erp-source`,
          null,
          {
            params: {
              erpSource,
              pageNumber: String(page),
              pageSize: String(PAGE_SIZE),
              isActive: 'true',
            },
          },
        ),
      );
      const content = res.data?.content ?? [];
      out.push(...content);
      if (res.data?.last || content.length === 0) break;
      page++;
    }
    return out;
  }
}