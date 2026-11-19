import { HttpErrorResponse } from '@angular/common/http';
import { DecimalPipe, SlicePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import {
  CmsBannedChemicalsRef,
  CmsApplicableArea,
  CmsStandard,
  CmsStandardVersion,
  CmsApplicableAreaPayload,
  CmsStandardPayload,
  CmsStandardVersionPayload,
} from './cms-banned-chemicals-ref';
import { CmsBannedChemicalSearchQuery, CmsChemicalDatabase, CmsChemicalDatabaseEntry } from './cms-chemical-database';
import { CmsLov, CmsLovEntry } from './cms-lov';

type Tab = 'area' | 'standard' | 'version' | 'entries';

const TABS: { key: Tab; label: string }[] = [
  { key: 'area', label: 'Applicable Area' },
  { key: 'standard', label: 'Standard' },
  { key: 'version', label: 'Standard Version' },
  { key: 'entries', label: 'Banned Chemicals' },
];

const PAGE_SIZES = [20, 50, 100];

@Component({
  selector: 'app-cms-banned-chemicals-page',
  imports: [DecimalPipe, SlicePipe],
  styleUrl: './cms-banned-chemicals-page.scss',
  template: `
    <div class="md">
      <!-- No title row: the tabs open the page, with the loading note
           beside them. -->
      <div class="md__bar">
        <nav class="md__tabs">
          @for (t of tabs; track t.key) {
            <button type="button" class="md__tab" [class.is-on]="tab() === t.key" (click)="selectTab(t.key)">{{ t.label }}</button>
          }
        </nav>
        @if (loading() && rowCount() === 0) { <span class="md__loading">Loading…</span> }
      </div>

      @if (formError()) {
        <div class="md__banner md__banner--error">{{ formError() }}</div>
      }
      @if (formSuccess()) {
        <div class="md__banner md__banner--success">{{ formSuccess() }}</div>
      }

      <!-- ── Applicable Area ─────────────────────────────────────────── -->
      @if (tab() === 'area') {
        <form class="md__form" (submit)="submitArea($event)">
          <input class="md__input" type="text" placeholder="Area name (e.g. MRSL)" [value]="areaName()" (input)="areaName.set(asInput($event))" required />
          <button type="submit" class="btn btn--primary" [disabled]="!areaName().trim() || saving()">
            {{ editingAreaOid() ? 'Save changes' : '+ Add Area' }}
          </button>
          @if (editingAreaOid()) {
            <button type="button" class="btn" (click)="cancelAreaEdit()">Cancel</button>
          }
        </form>

        <div class="md__table">
          <div class="md__row md__row--head">
            <span class="md__c md__c--name">Area Name</span>
            <span class="md__c md__c--actions">Actions</span>
          </div>
          <div class="md__tableBody">
            @for (row of areas(); track row.oid) {
              <div class="md__row">
                <span class="md__c md__c--name">{{ row.areaName }}</span>
                <span class="md__c md__c--actions">
                  <button type="button" class="btn btn--sm" (click)="editArea(row)">Edit</button>
                  <button type="button" class="btn btn--sm btn--danger" [disabled]="deleting.has(row.oid)" (click)="deleteArea(row.oid)">
                    {{ deleting.has(row.oid) ? 'Deleting…' : 'Delete' }}
                  </button>
                </span>
              </div>
            } @empty {
              @if (!loading()) { <div class="md__empty">No applicable areas yet.</div> }
            }
          </div>
        </div>
      }

      <!-- ── Standard ─────────────────────────────────────────────────── -->
      @if (tab() === 'standard') {
        <form class="md__form md__form--grid" (submit)="submitStandard($event)">
          <input class="md__input" type="text" placeholder="Standard name" [value]="standardName()" (input)="standardName.set(asInput($event))" required />
          <input class="md__input" type="text" placeholder="Standard code" [value]="standardCode()" (input)="standardCode.set(asInput($event))" required />
          <select class="md__input" (change)="standardAreaOid.set(+asSelect($event))" required>
            <option value="">Applicable Area…</option>
            @for (a of allAreas.value(); track a.oid) {
              <option [value]="a.oid" [selected]="standardAreaOid() === a.oid">{{ a.areaName }}</option>
            }
          </select>
          <label class="md__check"><input type="checkbox" [checked]="standardActive()" (change)="standardActive.set(asChecked($event))" /> Active</label>
          <button type="submit" class="btn btn--primary" [disabled]="!canSubmitStandard() || saving()">
            {{ editingStandardOid() ? 'Save changes' : '+ Add Standard' }}
          </button>
          @if (editingStandardOid()) {
            <button type="button" class="btn" (click)="cancelStandardEdit()">Cancel</button>
          }
        </form>

        <div class="md__table">
          <div class="md__row md__row--head">
            <span class="md__c md__c--name">Standard</span>
            <span class="md__c md__c--code">Code</span>
            <span class="md__c md__c--group">Applicable Area</span>
            <span class="md__c md__c--sync">Active</span>
            <span class="md__c md__c--actions">Actions</span>
          </div>
          <div class="md__tableBody">
            @for (row of standards(); track row.oid) {
              <div class="md__row">
                <span class="md__c md__c--name">{{ row.standardName }}</span>
                <span class="md__c md__c--code">{{ row.standardCode }}</span>
                <span class="md__c md__c--group">{{ row.applicableAreaName }}</span>
                <span class="md__c md__c--sync">
                  <span class="pill" [class]="row.active ? 'pill--ok' : 'pill--muted'">{{ row.active ? 'Active' : 'Inactive' }}</span>
                </span>
                <span class="md__c md__c--actions">
                  <button type="button" class="btn btn--sm" (click)="editStandard(row)">Edit</button>
                  <button type="button" class="btn btn--sm btn--danger" [disabled]="deleting.has(row.oid)" (click)="deleteStandard(row.oid)">
                    {{ deleting.has(row.oid) ? 'Deleting…' : 'Delete' }}
                  </button>
                </span>
              </div>
            } @empty {
              @if (!loading()) { <div class="md__empty">No standards yet.</div> }
            }
          </div>
        </div>
      }

      <!-- ── Standard Version ─────────────────────────────────────────── -->
      @if (tab() === 'version') {
        <form class="md__form md__form--grid" (submit)="submitVersion($event)">
          <input class="md__input" type="text" placeholder="Version name" [value]="versionName()" (input)="versionName.set(asInput($event))" required />
          <select class="md__input" (change)="versionStandardOid.set(+asSelect($event))" required>
            <option value="">Standard…</option>
            @for (s of allStandards.value(); track s.oid) {
              <option [value]="s.oid" [selected]="versionStandardOid() === s.oid">{{ s.standardName }}</option>
            }
          </select>
          <label class="md__labelled">
            <span class="md__labelledText">Effective date</span>
            <input class="md__input" type="date" [value]="versionEffectiveDate()" (input)="versionEffectiveDate.set(asInput($event))" required />
          </label>
          <label class="md__labelled">
            <span class="md__labelledText">Expiry date</span>
            <input class="md__input" type="date" [value]="versionExpiryDate()" (input)="versionExpiryDate.set(asInput($event))" required />
          </label>
          <input class="md__input md__input--wide" type="text" placeholder="Comments (optional)" [value]="versionComments()" (input)="versionComments.set(asInput($event))" />
          <label class="md__check"><input type="checkbox" [checked]="versionActive()" (change)="versionActive.set(asChecked($event))" /> Active</label>

          @if (!editingVersionOid()) {
            <label class="md__fileBtn">
              &#128206; {{ versionFiles().length ? versionFiles().length + ' file(s) attached' : 'Attach file (optional)' }}
              <input type="file" accept=".pdf,.csv,.xlsx,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" multiple hidden (change)="setVersionFiles(asFileInput($event).files)" />
            </label>
          }

          <button type="submit" class="btn btn--primary" [disabled]="!canSubmitVersion() || saving()">
            {{ editingVersionOid() ? 'Save changes' : '+ Add Standard Version' }}
          </button>
          @if (editingVersionOid()) {
            <button type="button" class="btn" (click)="cancelVersionEdit()">Cancel</button>
          }
        </form>
        @if (editingVersionOid()) {
          <p class="md__note">Attachments can only be added when a Standard Version is first created, not when editing.</p>
        }

        <div class="md__table">
          <div class="md__row md__row--head">
            <span class="md__c md__c--name">Version</span>
            <span class="md__c md__c--group">Standard</span>
            <span class="md__c md__c--mod">Effective</span>
            <span class="md__c md__c--mod">Expiry</span>
            <span class="md__c md__c--sync">Active</span>
            <span class="md__c md__c--actions">Actions</span>
          </div>
          <div class="md__tableBody">
            @for (row of versions(); track row.oid) {
              <div class="md__row">
                <span class="md__c md__c--name">{{ row.versionName }}</span>
                <span class="md__c md__c--group">{{ row.standardName }}</span>
                <span class="md__c md__c--mod">{{ row.effectiveDate | slice: 0 : 10 }}</span>
                <span class="md__c md__c--mod">{{ row.expiryDate | slice: 0 : 10 }}</span>
                <span class="md__c md__c--sync">
                  <span class="pill" [class]="row.active ? 'pill--ok' : 'pill--muted'">{{ row.active ? 'Active' : 'Inactive' }}</span>
                </span>
                <span class="md__c md__c--actions">
                  <button type="button" class="btn btn--sm" (click)="editVersion(row)">Edit</button>
                  <button type="button" class="btn btn--sm btn--danger" [disabled]="deleting.has(row.oid)" (click)="deleteVersion(row.oid)">
                    {{ deleting.has(row.oid) ? 'Deleting…' : 'Delete' }}
                  </button>
                </span>
              </div>
            } @empty {
              @if (!loading()) { <div class="md__empty">No standard versions yet.</div> }
            }
          </div>
        </div>
      }

      <!-- ── Banned Chemicals ─────────────────────────────────────────
           Read-only: this list is now sourced from the dedicated lookup
           endpoint and is no longer managed from here (see note in the
           component class). Filters query the server directly. -->
      @if (tab() === 'entries') {
        <form class="md__form md__form--grid" (submit)="$event.preventDefault()">
          <input
            class="md__input"
            type="text"
            placeholder="Chemical name…"
            [value]="entryFilters().chemicalName ?? ''"
            (input)="patchEntryFilter({ chemicalName: asInput($event) })"
          />
          <input
            class="md__input"
            type="text"
            placeholder="CAS number…"
            [value]="entryFilters().casNumber ?? ''"
            (input)="patchEntryFilter({ casNumber: asInput($event) })"
          />
          <input
            class="md__input"
            type="text"
            placeholder="Standard…"
            [value]="entryFilters().standardName ?? ''"
            (input)="patchEntryFilter({ standardName: asInput($event) })"
          />
          <input
            class="md__input"
            type="text"
            placeholder="Applicable area…"
            [value]="entryFilters().applicableArea ?? ''"
            (input)="patchEntryFilter({ applicableArea: asInput($event) })"
          />
        </form>

        <div class="md__table">
          <div class="md__row md__row--head">
            <span class="md__c md__c--group">Chemical Group</span>
            <span class="md__c md__c--group">Standard / Version</span>
            <span class="md__c md__c--group">Applicable Area</span>
            <span class="md__c md__c--mod">CAS</span>
            <span class="md__c md__c--mod">Max value</span>
          </div>
          <div class="md__tableBody">
            @for (row of entries(); track row.oid) {
              <div class="md__row">
                <span class="md__c md__c--group">{{ row.chemicalGroupName || '—' }}</span>
                <span class="md__c md__c--group">{{ row.standardName || '—' }} / {{ row.standardVersion || '—' }}</span>
                <span class="md__c md__c--group">{{ row.applicableArea || '—' }}</span>
                <span class="md__c md__c--mod">{{ row.casSetNumber ?? '—' }}</span>
                <span class="md__c md__c--mod">{{ row.maxAllowedValue ?? '—' }} {{ row.unit }}</span>
              </div>
            } @empty {
              @if (!loading()) { <div class="md__empty">No banned-chemical entries match.</div> }
            }
          </div>
        </div>
      }

      <footer class="md__foot">
        <span class="md__count">{{ total() | number }} records · showing {{ rowCount() }}</span>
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
            <button type="button" class="btn" [disabled]="loading()" (click)="loadMore()">{{ loading() ? 'Loading…' : 'Load more' }}</button>
          } @else {
            <span class="md__end">End of results</span>
          }
        </span>
      </footer>
    </div>
  `,
})
export class CmsBannedChemicalsPage {
  private readonly ref = inject(CmsBannedChemicalsRef);
  private readonly chemDb = inject(CmsChemicalDatabase);
  private readonly lov = inject(CmsLov);

  protected tabs = TABS;
  protected pageSizes = PAGE_SIZES;
  protected tab = signal<Tab>('area');
  protected pageSize = signal(PAGE_SIZES[1]);

  protected areas = signal<CmsApplicableArea[]>([]);
  protected standards = signal<CmsStandard[]>([]);
  protected versions = signal<CmsStandardVersion[]>([]);
  protected entries = signal<CmsChemicalDatabaseEntry[]>([]);

  protected total = signal(0);
  protected loading = signal(false);
  protected hasMore = signal(false);
  protected saving = signal(false);
  protected deleting = new Set<number>();
  private nextPage = 0;

  protected formError = signal<string | null>(null);
  protected formSuccess = signal<string | null>(null);

  // Reference dropdown data — fetched once, generously sized (these are
  // small reference tables compared to inventory/item-name).
  private _allAreas = signal<CmsApplicableArea[]>([]);
  private _allStandards = signal<CmsStandard[]>([]);
  private _allGroups = signal<CmsLovEntry[]>([]);

  protected get allAreas() {
    return { value: () => this._allAreas() };
  }
  protected get allStandards() {
    return { value: () => this._allStandards() };
  }
  protected get allGroups() {
    return { value: () => this._allGroups() };
  }

  // ── Form state: Applicable Area ──────────────────────────────────────
  protected areaName = signal('');
  protected editingAreaOid = signal<number | null>(null);

  // ── Form state: Standard ──────────────────────────────────────────────
  protected standardName = signal('');
  protected standardCode = signal('');
  protected standardAreaOid = signal(0);
  protected standardActive = signal(true);
  protected editingStandardOid = signal<number | null>(null);

  // ── Form state: Standard Version ─────────────────────────────────────
  protected versionName = signal('');
  protected versionStandardOid = signal(0);
  protected versionEffectiveDate = signal('');
  protected versionExpiryDate = signal('');
  protected versionComments = signal('');
  protected versionActive = signal(true);
  protected versionFiles = signal<File[]>([]);
  protected editingVersionOid = signal<number | null>(null);

  // ── Filters: Banned Chemicals (read-only lookup) ─────────────────────
  protected entryFilters = signal<CmsBannedChemicalSearchQuery>({});
  private entryFilterTimer?: ReturnType<typeof setTimeout>;

  protected patchEntryFilter(patch: Partial<CmsBannedChemicalSearchQuery>): void {
    this.entryFilters.update((f) => ({ ...f, ...patch }));
    clearTimeout(this.entryFilterTimer);
    this.entryFilterTimer = setTimeout(() => void this.reload(), 300);
  }

  constructor() {
    void this.loadReferenceData();
    void this.reload();
  }

  private async loadReferenceData(): Promise<void> {
    try {
      const [areasRes, standardsRes, groups] = await Promise.all([
        this.ref.listApplicableAreas(0, 200),
        this.ref.listStandards(0, 200),
        this.lov.listPage('group', 0, 200),
      ]);
      this._allAreas.set(areasRes.items);
      this._allStandards.set(standardsRes.items);
      this._allGroups.set(groups.items);
    } catch {
      // Reference dropdowns failing to load shouldn't block the tab lists
      // themselves — the create forms will just show empty dropdowns.
    }
  }

  protected rowCount(): number {
    switch (this.tab()) {
      case 'area':
        return this.areas().length;
      case 'standard':
        return this.standards().length;
      case 'version':
        return this.versions().length;
      case 'entries':
        return this.entries().length;
    }
  }

  protected asInput = (e: Event): string => (e.target as HTMLInputElement).value;
  protected asSelect = (e: Event): string => (e.target as HTMLSelectElement).value;
  protected asChecked = (e: Event): boolean => (e.target as HTMLInputElement).checked;
  protected asFileInput = (e: Event) => e.target as HTMLInputElement;

  protected setVersionFiles(files: FileList | null): void {
    this.versionFiles.set(files ? Array.from(files) : []);
  }

  protected selectTab(t: Tab): void {
    if (this.tab() === t) return;
    this.tab.set(t);
    this.formError.set(null);
    this.formSuccess.set(null);
    void this.reload();
  }

  protected setPageSize(size: number): void {
    this.pageSize.set(size);
    void this.reload();
  }

  private describeError(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      const body = err.error;
      if (body && typeof body === 'object') {
        const detail = (body as Record<string, unknown>)['error'];
        if (typeof detail === 'string') return detail;
        if (detail && typeof detail === 'object') {
          const d = (detail as Record<string, unknown>)['detail'];
          if (typeof d === 'string') return d;
        }
        const message = (body as Record<string, unknown>)['message'];
        if (typeof message === 'string') return message;
      }
      return `${err.status} ${err.statusText}`;
    }
    return err instanceof Error ? err.message : 'Failed';
  }

  // ── Pagination ────────────────────────────────────────────────────────
  protected async reload(): Promise<void> {
    this.loading.set(true);
    this.nextPage = 0;
    try {
      const res = await this.fetchTabPage(0);
      this.applyTabPage(res, false);
      this.nextPage = 1;
    } catch (err) {
      this.formError.set(this.describeError(err));
    } finally {
      this.loading.set(false);
    }
  }

  protected async loadMore(): Promise<void> {
    if (this.loading() || !this.hasMore()) return;
    this.loading.set(true);
    try {
      const res = await this.fetchTabPage(this.nextPage);
      this.applyTabPage(res, true);
      this.nextPage += 1;
    } catch (err) {
      this.formError.set(this.describeError(err));
    } finally {
      this.loading.set(false);
    }
  }

  private fetchTabPage(page: number) {
    const size = this.pageSize();
    switch (this.tab()) {
      case 'area':
        return this.ref.listApplicableAreas(page, size);
      case 'standard':
        return this.ref.listStandards(page, size);
      case 'version':
        return this.ref.listStandardVersions(page, size);
      case 'entries':
        return this.chemDb
          .search(this.entryFilters(), page, size)
          .then((r) => ({ items: r.items, totalElements: r.totalElements, last: r.last }));
    }
  }

  private applyTabPage(res: { items: unknown[]; totalElements: number; last: boolean }, append: boolean): void {
    this.total.set(res.totalElements);
    this.hasMore.set(!res.last);
    switch (this.tab()) {
      case 'area':
        this.areas.update((cur) => (append ? [...cur, ...(res.items as CmsApplicableArea[])] : (res.items as CmsApplicableArea[])));
        break;
      case 'standard':
        this.standards.update((cur) => (append ? [...cur, ...(res.items as CmsStandard[])] : (res.items as CmsStandard[])));
        break;
      case 'version':
        this.versions.update((cur) => (append ? [...cur, ...(res.items as CmsStandardVersion[])] : (res.items as CmsStandardVersion[])));
        break;
      case 'entries':
        this.entries.update((cur) =>
          append ? [...cur, ...(res.items as CmsChemicalDatabaseEntry[])] : (res.items as CmsChemicalDatabaseEntry[]),
        );
        break;
    }
  }

  // ── Applicable Area CRUD ──────────────────────────────────────────────
  protected editArea(row: CmsApplicableArea): void {
    this.editingAreaOid.set(row.oid);
    this.areaName.set(row.areaName);
  }

  protected cancelAreaEdit(): void {
    this.editingAreaOid.set(null);
    this.areaName.set('');
  }

  protected async submitArea(e: Event): Promise<void> {
    e.preventDefault();
    if (!this.areaName().trim() || this.saving()) return;
    this.saving.set(true);
    this.formError.set(null);
    const payload: CmsApplicableAreaPayload = { areaName: this.areaName().trim() };
    try {
      if (this.editingAreaOid()) {
        await this.ref.updateApplicableArea(this.editingAreaOid()!, payload);
        this.formSuccess.set('Applicable area updated.');
      } else {
        await this.ref.createApplicableArea(payload);
        this.formSuccess.set('Applicable area created.');
      }
      this.cancelAreaEdit();
      await this.reload();
      await this.loadReferenceData();
    } catch (err) {
      this.formError.set(this.describeError(err));
    } finally {
      this.saving.set(false);
    }
  }

  protected async deleteArea(oid: number): Promise<void> {
    this.deleting.add(oid);
    try {
      await this.ref.deleteApplicableArea(oid);
      await this.reload();
      await this.loadReferenceData();
    } catch (err) {
      this.formError.set(this.describeError(err));
    } finally {
      this.deleting.delete(oid);
    }
  }

  // ── Standard CRUD ─────────────────────────────────────────────────────
  protected canSubmitStandard(): boolean {
    return !!(this.standardName().trim() && this.standardCode().trim() && this.standardAreaOid());
  }

  protected editStandard(row: CmsStandard): void {
    this.editingStandardOid.set(row.oid);
    this.standardName.set(row.standardName);
    this.standardCode.set(row.standardCode);
    this.standardAreaOid.set(row.applicableAreaOid);
    this.standardActive.set(row.active);
  }

  protected cancelStandardEdit(): void {
    this.editingStandardOid.set(null);
    this.standardName.set('');
    this.standardCode.set('');
    this.standardAreaOid.set(0);
    this.standardActive.set(true);
  }

  protected async submitStandard(e: Event): Promise<void> {
    e.preventDefault();
    if (!this.canSubmitStandard() || this.saving()) return;
    this.saving.set(true);
    this.formError.set(null);
    const payload: CmsStandardPayload = {
      standardName: this.standardName().trim(),
      standardCode: this.standardCode().trim(),
      active: this.standardActive(),
      applicableAreaOid: this.standardAreaOid(),
    };
    try {
      if (this.editingStandardOid()) {
        await this.ref.updateStandard(this.editingStandardOid()!, payload);
        this.formSuccess.set('Standard updated.');
      } else {
        await this.ref.createStandard(payload);
        this.formSuccess.set('Standard created.');
      }
      this.cancelStandardEdit();
      await this.reload();
      await this.loadReferenceData();
    } catch (err) {
      this.formError.set(this.describeError(err));
    } finally {
      this.saving.set(false);
    }
  }

  protected async deleteStandard(oid: number): Promise<void> {
    this.deleting.add(oid);
    try {
      await this.ref.deleteStandard(oid);
      await this.reload();
      await this.loadReferenceData();
    } catch (err) {
      this.formError.set(this.describeError(err));
    } finally {
      this.deleting.delete(oid);
    }
  }

  // ── Standard Version CRUD ─────────────────────────────────────────────
  protected canSubmitVersion(): boolean {
    return !!(this.versionName().trim() && this.versionStandardOid() && this.versionEffectiveDate() && this.versionExpiryDate());
  }

  protected editVersion(row: CmsStandardVersion): void {
    this.editingVersionOid.set(row.oid);
    this.versionName.set(row.versionName);
    this.versionStandardOid.set(row.standardOid);
    this.versionEffectiveDate.set(row.effectiveDate?.slice(0, 10) ?? '');
    this.versionExpiryDate.set(row.expiryDate?.slice(0, 10) ?? '');
    this.versionComments.set(row.comments ?? '');
    this.versionActive.set(row.active);
    this.versionFiles.set([]);
  }

  protected cancelVersionEdit(): void {
    this.editingVersionOid.set(null);
    this.versionName.set('');
    this.versionStandardOid.set(0);
    this.versionEffectiveDate.set('');
    this.versionExpiryDate.set('');
    this.versionComments.set('');
    this.versionActive.set(true);
    this.versionFiles.set([]);
  }

  protected async submitVersion(e: Event): Promise<void> {
    e.preventDefault();
    if (!this.canSubmitVersion() || this.saving()) return;
    this.saving.set(true);
    this.formError.set(null);
    const payload: CmsStandardVersionPayload = {
      versionName: this.versionName().trim(),
      standardOid: this.versionStandardOid(),
      effectiveDate: this.versionEffectiveDate(),
      expiryDate: this.versionExpiryDate(),
      comments: this.versionComments(),
      active: this.versionActive(),
    };
    try {
      if (this.editingVersionOid()) {
        await this.ref.updateStandardVersion(this.editingVersionOid()!, payload);
        this.formSuccess.set('Standard version updated.');
      } else {
        await this.ref.createStandardVersion(payload, this.versionFiles());
        this.formSuccess.set('Standard version created.');
      }
      this.cancelVersionEdit();
      await this.reload();
    } catch (err) {
      this.formError.set(this.describeError(err));
    } finally {
      this.saving.set(false);
    }
  }

  protected async deleteVersion(oid: number): Promise<void> {
    this.deleting.add(oid);
    try {
      await this.ref.deleteStandardVersion(oid);
      await this.reload();
    } catch (err) {
      this.formError.set(this.describeError(err));
    } finally {
      this.deleting.delete(oid);
    }
  }

}
