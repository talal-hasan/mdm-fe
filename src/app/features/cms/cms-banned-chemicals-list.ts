import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { cmsErrorMessage } from './cms-error';
import {
  CmsBannedChemicalSearchQuery,
  CmsChemicalDatabase,
  CmsChemicalDatabaseEntry,
  casMatches,
  normalizeCas,
  parseCasList,
} from './cms-chemical-database';

const PAGE_SIZES = [20, 50, 100];

interface Filters {
  chemicalName: string;
  cas: string;
  standardName: string;
  chemicalGroup: string;
  applicableArea: string;
  casSet: string;
}

const EMPTY_FILTERS: Filters = { chemicalName: '', cas: '', standardName: '', chemicalGroup: '', applicableArea: '', casSet: '' };

/**
 * The banned-chemical reference list as a Master data tab: the same
 * entries the verify dialog's Verify tab searches, read-only, laid out
 * like the other LOV tabs. Each entry's individual chemicals open beneath
 * its row.
 */
@Component({
  selector: 'app-cms-banned-chemicals-list',
  imports: [DecimalPipe],
  // Master data's own sheet, so this tab is indistinguishable from the
  // LOV tabs around it; the second adds only the chemicals sub-table.
  styleUrls: ['./cms-master-data.scss', './cms-banned-chemicals-list.scss'],
  template: `
    <div class="md__filters">
      <input
        class="md__search"
        type="text"
        placeholder="Chemical name…"
        aria-label="Chemical name"
        [value]="filters().chemicalName"
        (input)="patch({ chemicalName: asInput($event) })"
      />
      <input
        class="md__search"
        type="text"
        placeholder="CAS number(s), e.g. 867-36-7, 50-00-0"
        aria-label="CAS numbers, separated by commas"
        title="One or more CAS numbers, separated by commas"
        [value]="filters().cas"
        (input)="patch({ cas: asInput($event) })"
      />
      <input
        class="md__search"
        type="text"
        placeholder="Standard…"
        aria-label="Standard"
        [value]="filters().standardName"
        (input)="patch({ standardName: asInput($event) })"
      />
      <input
        class="md__search"
        type="text"
        placeholder="Chemical group…"
        aria-label="Chemical group"
        [value]="filters().chemicalGroup"
        (input)="patch({ chemicalGroup: asInput($event) })"
      />
      <input
        class="md__search"
        type="text"
        placeholder="Applicable area…"
        aria-label="Applicable area"
        [value]="filters().applicableArea"
        (input)="patch({ applicableArea: asInput($event) })"
      />
      <input
        class="md__search"
        type="text"
        inputmode="numeric"
        placeholder="CAS set #"
        aria-label="CAS set number"
        [value]="filters().casSet"
        (input)="patch({ casSet: asInput($event) })"
      />
      @if (hasFilters()) {
        <button type="button" class="btn" (click)="clear()">Clear filters</button>
      }
    </div>
    @if (casSetInvalid()) {
      <p class="bc__hint">CAS set # is a whole number — that filter is ignored until it is one.</p>
    }

    @if (loadError()) {
      <div class="md__banner md__banner--error">Failed to load: {{ loadError() }}</div>
    } @else {
      <div class="md__table bc__table">
        <div class="md__row md__row--head">
          <span class="md__c md__c--name">Chemical Group</span>
          <span class="md__c">Standard</span>
          <span class="md__c">Code</span>
          <span class="md__c">Version</span>
          <span class="md__c">Applicable Area</span>
          <span class="md__c">Max Allowed</span>
          <span class="md__c">CAS Set #</span>
          <span class="md__c">Chemicals</span>
        </div>
        <div class="md__tableBody">
          @for (row of items(); track row.oid) {
            <div class="md__row">
              <span class="md__c md__c--name">{{ row.chemicalGroupName || '—' }}</span>
              <span class="md__c">{{ row.standardName || '—' }}</span>
              <span class="md__c md__c--muted">{{ row.standardCode || '—' }}</span>
              <span class="md__c">{{ row.standardVersion || '—' }}</span>
              <span class="md__c">{{ row.applicableArea || '—' }}</span>
              <span class="md__c">{{ row.maxAllowedValue ?? '—' }} {{ row.unit || '' }}</span>
              <span class="md__c">{{ row.casSetNumber ?? '—' }}</span>
              <span class="md__c">
                <button
                  type="button"
                  class="btn btn--sm"
                  [disabled]="!row.chemicals.length"
                  [attr.aria-expanded]="expanded().has(row.oid)"
                  (click)="toggle(row.oid)"
                >
                  {{ row.chemicals.length }} chemical(s)
                  @if (row.chemicals.length) {
                    <span class="bc__caret" [class.bc__caret--open]="expanded().has(row.oid)">&#9662;</span>
                  }
                </button>
              </span>
            </div>
            @if (expanded().has(row.oid) && row.chemicals.length) {
              <!-- One small card per chemical, four to a row, so an entry
                   covering many chemicals opens to a few lines rather
                   than a long table. -->
              <ul class="bc__chems">
                @for (x of row.chemicals; track $index) {
                  <li class="bc__chem" [class.bc__chem--hit]="casHit(x.casNumber)">
                    <span class="bc__chemCas">{{ x.casNumber?.trim() || '—' }}</span>
                    <span class="bc__chemName" [title]="x.chemicalName || ''">{{ x.chemicalName || '—' }}</span>
                  </li>
                }
              </ul>
            }
          } @empty {
            @if (!loading()) {
              <div class="md__empty">No banned-chemical entries match.</div>
            }
          }
        </div>
      </div>

      <footer class="md__foot">
        <span class="md__count">{{ total() | number }} records · showing {{ items().length }}</span>
        <span class="md__footright">
          <label class="md__per">
            Per page
            <select (change)="setPageSize(+asSelect($event))">
              @for (n of pageSizes; track n) {
                <option [value]="n" [selected]="n === pageSize()">{{ n }}</option>
              }
            </select>
          </label>
          @if (hasMore()) {
            <button type="button" class="btn" [disabled]="loading()" (click)="loadMore()">
              {{ loading() ? 'Loading…' : 'Load more' }}
            </button>
          } @else {
            <span class="md__end">{{ loading() ? 'Loading…' : 'End of results' }}</span>
          }
        </span>
      </footer>
    }
  `,
})
export class CmsBannedChemicalsList {
  private readonly chemDb = inject(CmsChemicalDatabase);

  protected pageSizes = PAGE_SIZES;
  protected pageSize = signal(PAGE_SIZES[1]);
  protected filters = signal<Filters>(EMPTY_FILTERS);
  protected items = signal<CmsChemicalDatabaseEntry[]>([]);
  protected total = signal(0);
  protected loading = signal(false);
  protected hasMore = signal(false);
  protected loadError = signal<string | null>(null);
  protected expanded = signal<ReadonlySet<number>>(new Set());

  private nextPage = 0;
  private timer?: ReturnType<typeof setTimeout>;
  // Bumped per reload, so a slow response a newer search has superseded
  // is dropped instead of overwriting it.
  private generation = 0;
  // The CAS numbers the list on screen was searched for (normalized).
  private searchedCas = signal<string[]>([]);

  protected casSetInvalid = computed(() => {
    const v = this.filters().casSet.trim();
    return !!v && !/^\d+$/.test(v);
  });

  protected hasFilters = computed(() => Object.values(this.filters()).some((v) => v.trim()));

  constructor() {
    void this.reload();
  }

  protected asInput = (e: Event): string => (e.target as HTMLInputElement).value;
  protected asSelect = (e: Event): string => (e.target as HTMLSelectElement).value;

  protected patch(p: Partial<Filters>): void {
    this.filters.update((f) => ({ ...f, ...p }));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.reload(), 300);
  }

  protected clear(): void {
    clearTimeout(this.timer);
    this.filters.set(EMPTY_FILTERS);
    void this.reload();
  }

  protected setPageSize(size: number): void {
    this.pageSize.set(size);
    void this.reload();
  }

  protected toggle(oid: number): void {
    this.expanded.update((s) => {
      const next = new Set(s);
      if (next.has(oid)) next.delete(oid);
      else next.add(oid);
      return next;
    });
  }

  protected casHit(casNumber: string | null | undefined): boolean {
    return casMatches(casNumber, this.searchedCas());
  }

  private query(): CmsBannedChemicalSearchQuery {
    const f = this.filters();
    const q: CmsBannedChemicalSearchQuery = {};
    const set = (key: 'chemicalName' | 'standardName' | 'chemicalGroup' | 'applicableArea', v: string) => {
      if (v.trim()) q[key] = v.trim();
    };
    set('chemicalName', f.chemicalName);
    set('standardName', f.standardName);
    set('chemicalGroup', f.chemicalGroup);
    set('applicableArea', f.applicableArea);
    if (/^\d+$/.test(f.casSet.trim())) q.casSetNumber = Number(f.casSet.trim());
    return q;
  }

  protected async reload(): Promise<void> {
    const gen = ++this.generation;
    this.loading.set(true);
    this.loadError.set(null);
    this.items.set([]);
    this.nextPage = 0;
    const cas = parseCasList(this.filters().cas);
    try {
      if (cas.length) {
        // A CAS search is matched against each entry's chemicals and comes
        // back whole (see CmsChemicalDatabase.searchByCas) -- no paging.
        const hits = await this.chemDb.searchByCas(this.query(), cas);
        if (gen !== this.generation) return;
        const wanted = cas.map(normalizeCas);
        this.searchedCas.set(wanted);
        this.items.set(hits);
        this.total.set(hits.length);
        this.hasMore.set(false);
        // The match is inside the chemicals list, so those rows open up.
        this.expanded.set(new Set(hits.filter((e) => e.chemicals.some((x) => casMatches(x.casNumber, wanted))).map((e) => e.oid)));
      } else {
        const res = await this.chemDb.search(this.query(), 0, this.pageSize());
        if (gen !== this.generation) return;
        this.searchedCas.set([]);
        this.items.set(res.items);
        this.total.set(res.totalElements);
        this.hasMore.set(!res.last);
        this.nextPage = 1;
        this.expanded.set(new Set());
      }
    } catch (err) {
      if (gen === this.generation) this.loadError.set(cmsErrorMessage(err));
    } finally {
      if (gen === this.generation) this.loading.set(false);
    }
  }

  protected async loadMore(): Promise<void> {
    if (this.loading() || !this.hasMore()) return;
    const gen = this.generation;
    this.loading.set(true);
    try {
      const res = await this.chemDb.search(this.query(), this.nextPage, this.pageSize());
      if (gen !== this.generation) return;
      this.items.update((cur) => [...cur, ...res.items]);
      this.hasMore.set(!res.last);
      this.nextPage += 1;
    } catch (err) {
      if (gen === this.generation) this.loadError.set(cmsErrorMessage(err));
    } finally {
      if (gen === this.generation) this.loading.set(false);
    }
  }
}
