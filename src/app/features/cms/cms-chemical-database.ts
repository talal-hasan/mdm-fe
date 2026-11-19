import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

/** One individual banned chemical covered by a database entry. */
export interface CmsBannedChemical {
  chemicalOid: number | null;
  chemicalName: string | null;
  casNumber: string | null;
}

export interface CmsChemicalDatabaseEntry {
  oid: number;
  casSetNumber: number | null;
  maxAllowedValue: number | null;
  applicableArea: string | null;
  standardVersion: string | null;
  unit: string | null;
  chemicalGroupOid: number | null;
  chemicalGroupName: string | null;
  standardOid: number | null;
  standardName: string | null;
  standardCode: string | null;
  chemicals: CmsBannedChemical[];
}

/** Every field optional — the lookup endpoint filters server-side on
 *  whichever of these are actually sent. */
export interface CmsBannedChemicalSearchQuery {
  chemicalName?: string;
  casNumber?: string;
  standardName?: string;
  standardCode?: string;
  standardVersion?: string;
  chemicalGroup?: string;
  applicableArea?: string;
  casSetNumber?: number;
  maxAllowedValue?: number;
}

interface ApiPage<T> {
  content: T[];
  totalElements: number;
  last: boolean;
}

// The lookup endpoint's own response shape — a distinct schema from
// ChemicalDatabaseResponse (the old CRUD entity): the identifier field is
// named cmsDatabaseOid here, not oid, and each row nests the individual
// banned chemicals it covers. toChemicalEntry() below normalizes cmsDatabaseOid
// back to `oid` so every existing caller (attachChemicalDatabases,
// selection-by-oid, etc.) keeps working unchanged — it is the same
// underlying identifier, just spelled differently on this endpoint.
interface BannedChemicalDatabaseSearchRow {
  cmsDatabaseOid: number;
  casSetNumber: number | null;
  maxAllowedValue: number | null;
  applicableArea: string | null;
  standardVersion: string | null;
  unit: string | null;
  standardOid: number | null;
  standardName: string | null;
  standardCode: string | null;
  chemicalGroupOid: number | null;
  chemicalGroupName: string | null;
  chemicals?: CmsBannedChemical[] | null;
}

/**
 * Banned chemicals are now a read-only reference list, fetched only through
 * the dedicated lookup/search endpoint below — this app no longer creates,
 * edits or deletes entries (that's managed upstream of MDM). fetchPage(),
 * the old plain CRUD list, stays only because cms-verify-dialog's initial
 * unfiltered load still uses it as a cheap "show me a page" call; search()
 * is what every filtered lookup (the verify dialog's search box, the
 * Banned Chemicals reference tab) goes through.
 */
@Injectable({ providedIn: 'root' })
export class CmsChemicalDatabase {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/chemical-database`;
  private readonly lookupBase = `${environment.cmsApiBaseUrl}/mdm/api/v1/cms/banned-chemical-databases`;

  async fetchPage(page: number, size: number): Promise<{ items: CmsChemicalDatabaseEntry[]; last: boolean; totalElements: number }> {
    const res = await firstValueFrom(
      this.http.get<ApiPage<CmsChemicalDatabaseEntry>>(this.base, { params: { page: String(page), size: String(size) } }),
    );
    return { items: (res.content ?? []).map(toChemicalEntry), last: res.last ?? true, totalElements: res.totalElements ?? 0 };
  }

  async search(
    query: CmsBannedChemicalSearchQuery,
    page: number,
    size: number,
  ): Promise<{ items: CmsChemicalDatabaseEntry[]; last: boolean; totalElements: number }> {
    let params = new HttpParams().set('page', String(page)).set('size', String(size));
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      params = params.set(key, String(value));
    }
    const res = await firstValueFrom(
      this.http.get<ApiPage<BannedChemicalDatabaseSearchRow>>(this.lookupBase, { params }),
    );
    return {
      items: (res.content ?? []).map(toChemicalEntry),
      last: res.last ?? true,
      totalElements: res.totalElements ?? 0,
    };
  }

  /**
   * Every entry that covers any of the given CAS numbers, with the other
   * filters in `query` applied by the server as usual.
   *
   * The server's own casNumber filter cannot be relied on alone: it takes
   * a single number, and stored CAS numbers are inconsistently spaced
   * (" 25154-52-3"), which a server-side match can miss. So the server
   * filter is tried first for a single number, and if that finds nothing
   * -- or several numbers were given -- the entries are scanned page by
   * page and matched here against each chemical's CAS number.
   */
  async searchByCas(query: CmsBannedChemicalSearchQuery, casNumbers: string[]): Promise<CmsChemicalDatabaseEntry[]> {
    const wanted = casNumbers.map(normalizeCas).filter(Boolean);
    if (!wanted.length) return (await this.search(query, 0, CAS_SCAN_PAGE_SIZE)).items;
    const rest: CmsBannedChemicalSearchQuery = { ...query };
    delete rest.casNumber;

    const scan = async (q: CmsBannedChemicalSearchQuery): Promise<CmsChemicalDatabaseEntry[]> => {
      const hits: CmsChemicalDatabaseEntry[] = [];
      for (let page = 0; page < CAS_SCAN_MAX_PAGES; page++) {
        const res = await this.search(q, page, CAS_SCAN_PAGE_SIZE);
        hits.push(...res.items.filter((e) => entryHasCas(e, wanted)));
        if (res.last || !res.items.length) break;
      }
      return hits;
    };

    if (wanted.length === 1) {
      const hits = await scan({ ...rest, casNumber: casNumbers.find((c) => normalizeCas(c)) });
      if (hits.length) return hits;
    }
    return scan(rest);
  }
}

// The lookup endpoint's own maximum page size.
const CAS_SCAN_PAGE_SIZE = 200;
// A ceiling on a full scan, so a runaway "last" flag cannot loop forever.
const CAS_SCAN_MAX_PAGES = 50;

/** A CAS number as compared: no whitespace anywhere, lower-cased (some
 *  arrive with a leading space, e.g. " 25154-52-3"). */
export function normalizeCas(v: string | null | undefined): string {
  return (v ?? '').replace(/\s+/g, '').toLowerCase();
}

/** The CAS numbers typed into a filter box: several may be given,
 *  separated by commas, semicolons or spaces. */
export function parseCasList(raw: string): string[] {
  return raw
    .split(/[,;\s]+/)
    .map((c) => c.trim())
    .filter(Boolean);
}

/** Whether a chemical's CAS number matches any of the (normalized) ones searched. */
export function casMatches(casNumber: string | null | undefined, wanted: string[]): boolean {
  const cas = normalizeCas(casNumber);
  return !!cas && wanted.some((w) => cas.includes(w));
}

function entryHasCas(e: CmsChemicalDatabaseEntry, wanted: string[]): boolean {
  return e.chemicals.some((x) => casMatches(x.casNumber, wanted));
}

/**
 * Normalizes a banned-chemical database row to CmsChemicalDatabaseEntry.
 * The lookup endpoint and the item's attached-databases endpoint name the
 * identifier cmsDatabaseOid; the older CRUD shape calls it oid. Either is
 * accepted, and the nested list of individual chemicals is kept.
 */
export function toChemicalEntry(row: Partial<BannedChemicalDatabaseSearchRow> & { oid?: number }): CmsChemicalDatabaseEntry {
  return {
    oid: Number(row.cmsDatabaseOid ?? row.oid),
    casSetNumber: row.casSetNumber ?? null,
    maxAllowedValue: row.maxAllowedValue ?? null,
    applicableArea: row.applicableArea ?? null,
    standardVersion: row.standardVersion ?? null,
    unit: row.unit ?? null,
    chemicalGroupOid: row.chemicalGroupOid ?? null,
    chemicalGroupName: row.chemicalGroupName ?? null,
    standardOid: row.standardOid ?? null,
    standardName: row.standardName ?? null,
    standardCode: row.standardCode ?? null,
    chemicals: Array.isArray(row.chemicals) ? row.chemicals : [],
  };
}
