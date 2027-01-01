import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { CmsSupplierOption } from './cms-lov';

/** Asked for per request; the server may answer with smaller pages. */
export const SUPPLIER_PAGE_SIZE = 1000;
const PARALLEL_REQUESTS = 4;

interface SupplierPage {
  content: CmsSupplierOption[];
  totalPages: number;
  totalElements?: number;
}

/**
 * The whole supplier list, loaded in the background a few pages at a time.
 * The endpoint has no name search, so the dropdown can only find what has been
 * loaded. Root-provided: fetched once per session, not per wizard.
 */
@Injectable({ providedIn: 'root' })
export class CmsSupplierStore {
  private readonly http = inject(HttpClient);

  private readonly pages = signal<ReadonlyMap<number, CmsSupplierOption[]>>(new Map());
  private totalPages: number | null = null;

  readonly total = signal<number | null>(null);
  readonly loading = signal(false);
  readonly failed = signal(false);

  /** In server order, whatever order the pages arrived in. */
  readonly suppliers = computed(() => {
    const seen = new Set<number>();
    return [...this.pages().entries()]
      .sort(([a], [b]) => a - b)
      .flatMap(([, rows]) => rows)
      .filter((s) => !seen.has(s.oid) && !!seen.add(s.oid));
  });

  /** Starts, or resumes after a failure, fetching whatever is still missing. */
  async load(): Promise<void> {
    if (this.loading()) return;
    if (this.totalPages !== null && this.pages().size >= this.totalPages) return;
    this.loading.set(true);
    this.failed.set(false);
    try {
      // The first page says how many more there are.
      if (this.totalPages === null) await this.loadPage(0);
      const missing = Array.from({ length: this.totalPages! }, (_, i) => i).filter(
        (i) => !this.pages().has(i),
      );
      for (let i = 0; i < missing.length; i += PARALLEL_REQUESTS) {
        const batch = missing.slice(i, i + PARALLEL_REQUESTS);
        const results = await Promise.allSettled(batch.map((page) => this.loadPage(page)));
        if (results.some((r) => r.status === 'rejected')) throw new Error('Supplier page failed');
      }
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  private async loadPage(page: number): Promise<void> {
    const request = () =>
      firstValueFrom(
        this.http.get<SupplierPage>(`${environment.cmsApiBaseUrl}/mdm/api/v1/cms/supplier`, {
          params: { page: String(page), size: String(SUPPLIER_PAGE_SIZE), sort: 'name,asc' },
        }),
      );
    const res = await request().catch(request); // one retry
    this.totalPages = res.totalPages;
    if (res.totalElements != null) this.total.set(res.totalElements);
    const rows = (res.content ?? []).map((s) => ({ oid: s.oid, name: s.name }));
    this.pages.update((pages) => new Map(pages).set(page, rows));
  }
}
