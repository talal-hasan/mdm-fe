import { Component, ElementRef, computed, effect, inject, input, resource, signal, viewChild } from '@angular/core';
import { ErpSync, LOV_IMPORT_PATHS } from '../../system/erp-sync';
import { CdkConnectedOverlay, CdkOverlayOrigin, Overlay } from '@angular/cdk/overlay';
import { Lov, paramsEqual } from '../lov';
import { WizardStore } from '../wizard-store';
import { ContentComponentLov, ContentComponentLovs, ContentMaster, ContentMasters } from '../content-master';
import { ApparelBcps } from '../apparel-items';
import { ApiError } from '../api-error';
import { ContentComponentRow, FieldDef, LovOption } from '../wizard.types';

/** One pickable existing breakdown, from either catalog. `components` is
 *  present when the option already carries them (content masters) and
 *  absent when they have to be fetched (BCP). */
interface ExistingOption {
  id: string;
  label: string;
  // BCP only: its lookup code, which the components endpoint requires
  // alongside the oid.
  code?: string;
  meta?: string;
  components?: BreakdownComponent[];
}

/** The fields both catalogs' component DTOs share. */
interface BreakdownComponent {
  componentSequence: number;
  certificateOriginal: string | null;
  brandOriginal: string | null;
  prefixOriginal: string | null;
  fiberOriginal: string | null;
  postfixOriginal: string | null;
  ratio: number;
  certificateOid?: number | null;
  brandOid?: number | null;
  fiberOid?: number | null;
  compositionOid?: number | null;
}

/** Stored breakdown -> table rows. Oids come through where the source has
 *  them (content masters); a BCP breakdown is text-only, which is fine
 *  because these rows are read-only and travel as an oid, not as values. */
function toRows(components: BreakdownComponent[]): ContentComponentRow[] {
  return [...components]
    .sort((a, b) => (a.componentSequence ?? 0) - (b.componentSequence ?? 0))
    .map((c) => ({
      certificateOid: c.certificateOid ?? undefined,
      certificateLabel: c.certificateOriginal ?? undefined,
      brandOid: c.brandOid ?? undefined,
      brandLabel: c.brandOriginal ?? undefined,
      prefix: c.prefixOriginal ?? '',
      fiberOid: c.fiberOid ?? undefined,
      fiberLabel: c.fiberOriginal ?? undefined,
      postfix: c.postfixOriginal ?? '',
      ratio: c.ratio ?? 0,
      compositionOid: c.compositionOid ?? undefined,
    }));
}

const MAX_COMPONENTS = 5;

/**
 * The Content step's editor, in two modes:
 *
 *  - "new": build the breakdown row by row — Certificate, Brand, Content,
 *    Prefix, Postfix, Ratio. The rows are submitted inline with the item as
 *    contentComponents[].
 *  - "existing": pick an approved content master (Oracle) or a Blend
 *    Composition % (Datatex — field.existingSource: 'bcp'). Either way its
 *    components fill the same table read-only and only its oid is
 *    submitted. Editing an approved breakdown from inside the item wizard
 *    is deliberately not offered — that belongs to its own workflow.
 *
 * All state lives in WizardStore rather than local signals: the wizard
 * destroys and recreates the step component every time the user navigates
 * between steps.
 */
@Component({
  selector: 'app-content-master-field',
  imports: [CdkConnectedOverlay, CdkOverlayOrigin],
  styleUrl: './content-master-field.scss',
  template: `
    <div class="cm__modes" role="group" aria-label="Content source">
      <button
        type="button"
        class="cm__mode"
        [class.is-on]="mode() === 'new'"
        (click)="setMode('new')"
      >
        <span class="cm__modename">Create new content</span>
        <span class="cm__modehint">Build the breakdown row by row</span>
      </button>
      <button
        type="button"
        class="cm__mode"
        [class.is-on]="mode() === 'existing'"
        (click)="setMode('existing')"
      >
        <span class="cm__modename">Use existing content</span>
        <span class="cm__modehint">Reuse an approved content master</span>
      </button>
    </div>

    @if (mode() === 'existing') {
      @if (masterLabel()) {
        <div class="cm__chosen">
          <span class="cm__chosenname" [title]="masterLabel()">{{ masterLabel() }}</span>
          <span class="cm__chosenoid">#{{ masterOid() }}</span>
          <button type="button" (click)="clearMaster()" aria-label="Clear selected content">&#10005;</button>
        </div>
      } @else {
        <div class="cm__picker">
          <input
            #trigger
            cdkOverlayOrigin
            #origin="cdkOverlayOrigin"
            class="cm__search"
            [placeholder]="searchPlaceholder()"
            [value]="search()"
            (focus)="onFocus()"
            (blur)="closeSoon()"
            (input)="onSearchInput(asInput($event).value)"
            (keydown)="onKey($event)"
          />

          <ng-template
            cdkConnectedOverlay
            [cdkConnectedOverlayOrigin]="origin"
            [cdkConnectedOverlayOpen]="focused()"
            [cdkConnectedOverlayWidth]="triggerWidth()"
            [cdkConnectedOverlayPositions]="overlayPositions"
            [cdkConnectedOverlayViewportMargin]="8" [cdkConnectedOverlayScrollStrategy]="scrollStrategy" (detach)="focused.set(false)"
          >
            <div class="cm__menu" #menu>
              @for (o of options(); track o.id; let i = $index) {
                <button
                  type="button"
                  class="cm__option"
                  [class.cm__option--hl]="i === highlightIndex()"
                  (mouseenter)="highlightIndex.set(i)"
                  (mousedown)="$event.preventDefault(); pick(o)"
                >
                  <span class="cm__optname">{{ o.label }}</span>
                  @if (o.meta) { <span class="cm__optmeta">{{ o.meta }}</span> }
                </button>
              } @empty {
                <div class="cm__empty">{{ optionsLoading() ? 'Loading…' : emptyHint() }}</div>
              }
            </div>
          </ng-template>
        </div>
      }
    }

    @if (showTable()) {
      <div class="cm__tablewrap">
        <div class="cm__table" [class.cm__table--readonly]="readOnly()">
          <div class="cm__row cm__row--head">
            <span class="cm__c">Content @if (!readOnly()) { <span class="cm__req">•</span> }</span>
            <span class="cm__c">Certificate @if (!readOnly()) { <span class="cm__req">•</span> }</span>
            <span class="cm__c">Brand</span>
            <span class="cm__c">Prefix</span>
            <span class="cm__c">Postfix</span>
            <span class="cm__c cm__c--ratio">Ratio % <span class="cm__req">•</span></span>
            @if (!readOnly()) { <span class="cm__c cm__c--x"></span> }
          </div>

          @for (r of rows(); track $index; let i = $index) {
            <div class="cm__row">
              @if (readOnly()) {
                <!-- Every value here came from the approved breakdown and
                     stays fixed except the ratio: the split this item
                     actually uses can differ from the master's own, and
                     that is the one thing the wizard lets the user say. -->
                <span class="cm__c cm__val">{{ r.fiberLabel || '—' }}</span>
                <span class="cm__c cm__val">{{ r.certificateLabel || '—' }}</span>
                <span class="cm__c cm__val">{{ r.brandLabel || '—' }}</span>
                <span class="cm__c cm__val">{{ r.prefix || '—' }}</span>
                <span class="cm__c cm__val">{{ r.postfix || '—' }}</span>
                <span class="cm__c cm__c--ratio">
                  <input
                    class="cm__input cm__input--ratio"
                    type="number"
                    min="0"
                    max="100"
                    [value]="r.ratio"
                    [disabled]="i === 0"
                    [title]="ratioTitle(i)"
                    (input)="setRatio(i, +asInput($event).value)"
                  />
                </span>
              } @else {
                <span class="cm__c">
                  <select class="cm__input" [class.cm__input--missing]="r.fiberOid == null" (change)="setFiber(i, asSelect($event).value)">
                    <option value="" [selected]="r.fiberOid == null">Select content…</option>
                    @for (o of fibers(); track o.code ?? o.value) {
                      <option [value]="o.code" [selected]="String(r.fiberOid) === o.code">{{ o.label }}</option>
                    }
                  </select>
                </span>
                <span class="cm__c">
                  <select class="cm__input" (change)="setCertificate(i, asSelect($event).value)">
                    <option value="" [selected]="r.certificateOid == null">—</option>
                    @for (o of certificates(); track o.oid) {
                      <option [value]="o.oid" [selected]="r.certificateOid === o.oid">{{ lovLabel(o) }}</option>
                    }
                  </select>
                </span>
                <span class="cm__c">
                  <select
                    class="cm__input"
                    [disabled]="r.fiberOid == null"
                    [title]="r.fiberOid == null ? 'Select a Content value first' : ''"
                    (change)="setBrand(i, asSelect($event).value)"
                  >
                    <option value="" [selected]="r.brandOid == null">—</option>
                    @for (o of brandsFor(r.fiberOid); track o.oid) {
                      <option [value]="o.oid" [selected]="r.brandOid === o.oid">{{ lovLabel(o) }}</option>
                    }
                  </select>
                </span>
                <span class="cm__c">
                  <input class="cm__input" placeholder="—" [value]="r.prefix ?? ''" (input)="setText(i, 'prefix', asInput($event).value)" />
                </span>
                <span class="cm__c">
                  <input class="cm__input" placeholder="—" [value]="r.postfix ?? ''" (input)="setText(i, 'postfix', asInput($event).value)" />
                </span>
                <span class="cm__c cm__c--ratio">
                  <input
                    class="cm__input cm__input--ratio"
                    type="number"
                    min="0"
                    max="100"
                    [value]="r.ratio"
                    [disabled]="i === 0"
                    [title]="ratioTitle(i)"
                    (input)="setRatio(i, +asInput($event).value)"
                  />
                </span>
                <span class="cm__c cm__c--x">
                  <button type="button" class="cm__remove" (click)="removeRow(i)" aria-label="Remove component">&#10005;</button>
                </span>
              }
            </div>
          } @empty {
            <div class="cm__norows">
              @if (rowsLoading()) {
                Loading breakdown…
              } @else {
                {{ readOnly() ? 'This content has no components recorded.' : 'No components yet — add the first one below.' }}
              }
            </div>
          }
        </div>
      </div>

      <div class="cm__foot">
        @if (readOnly()) {
          <span class="cm__limit">Only the ratio is editable — the rest is fixed to the approved content.</span>
        } @else if (rows().length >= maxComponents) {
          <span class="cm__limit">Maximum {{ maxComponents }} components reached.</span>
        } @else {
          <button type="button" class="cm__add" (click)="addRow()">+ Add component</button>
        }

        <button type="button" class="cm__refresh" [disabled]="refreshing()" [title]="existingSource() === 'contentMaster' ? 'Sync content from Oracle, then reload Content, Certificate, Brand and existing-content lists' : 'Reload Content, Certificate, Brand and existing-content lists'" (click)="refreshLists()">
          {{ refreshing() ? 'Syncing…' : '↻ Refresh lists' }}
        </button>

        @if (rows().length) {
          <span class="cm__total" [class.cm__total--over]="over()">
            @if (!readOnly() && rows().length > 1) { <span class="cm__balanceHint">first row balances</span> }
            Total <span class="cm__badge">{{ total() }}% / 100%</span>
          </span>
        }
      </div>

      @if (rows().length) {
        <div class="cm__bar"><div class="cm__fill" [style.width.%]="Math.min(total(), 100)"></div></div>
      }
      @if (over()) { <p class="cm__err">Combined ratio can't exceed 100%.</p> }
      @if (!readOnly() && incompleteRows()) { <p class="cm__err">Every row needs a Content value, a Certificate, and a ratio above 0.</p> }
      @if (loadError()) { <p class="cm__err">{{ loadError() }}</p> }
    }
  `,
})
export class ContentMasterField {
  field = input.required<FieldDef>();

  private store = inject(WizardStore);
  private lov = inject(Lov);
  private contentMasters = inject(ContentMasters);
  private componentLovs = inject(ContentComponentLovs);
  private bcps = inject(ApparelBcps);
  private erp = inject(ErpSync);

  protected readonly Math = Math;
  protected readonly maxComponents = MAX_COMPONENTS;
  protected readonly String = String;

  protected search = signal('');
  private querySearch = signal(''); // debounced — this is what refetches masters
  protected focused = signal(false);
  protected rowsLoading = signal(false);
  protected loadError = signal<string | null>(null);

  private searchTimer?: ReturnType<typeof setTimeout>;
  private closeTimer?: ReturnType<typeof setTimeout>;

  // Keeps the open menu attached to its field while the wizard's own panel
  // scrolls (that panel is registered with cdkScrollable in
  // item-wizard.html -- without it the CDK only hears window scrolls and
  // the menu stayed put on screen while its field moved away), and closes
  // it once the field scrolls out of view rather than leaving it floating
  // over the header or footer. One instance per component: a strategy
  // can't be shared between overlays, and each of these components only
  // ever renders one menu at a time.
  protected readonly scrollStrategy = inject(Overlay).scrollStrategies.reposition({ autoClose: true });
  private trigger = viewChild<ElementRef<HTMLInputElement>>('trigger');
  private menuEl = viewChild<ElementRef<HTMLElement>>('menu');

  /** Keyboard-highlighted row in the existing-content list. */
  protected highlightIndex = signal(0);

  protected readonly overlayPositions = [
    { originX: 'start' as const, originY: 'bottom' as const, overlayX: 'start' as const, overlayY: 'top' as const, offsetY: 4 },
    { originX: 'start' as const, originY: 'top' as const, overlayX: 'start' as const, overlayY: 'bottom' as const, offsetY: -4 },
  ];

  protected triggerWidth = computed(() => {
    const el = this.trigger()?.nativeElement;
    return el ? el.getBoundingClientRect().width : 360;
  });

  // ── Store-backed state ────────────────────────────────────────────────
  // Keyed off the field so the control stays reusable, though only the
  // Oracle yarn forms use it today.
  private modeKey = computed(() => `${this.field().key}Mode`);
  private oidKey = computed(() => `${this.field().key}MasterOid`);
  private labelKey = computed(() => `${this.field().key}MasterLabel`);
  private codeKey = computed(() => `${this.field().key}MasterCode`);

  protected mode = computed<'new' | 'existing'>(() =>
    this.store.value(this.modeKey()) === 'existing' ? 'existing' : 'new',
  );
  protected masterOid = computed(() => (this.store.value(this.oidKey()) as string | undefined) ?? '');
  protected masterLabel = computed(() => (this.store.value(this.labelKey()) as string | undefined) ?? '');
  protected rows = computed<ContentComponentRow[]>(
    () => (this.store.value(this.field().key) as ContentComponentRow[]) ?? [],
  );

  protected total = computed(() => this.rows().reduce((s, r) => s + (r.ratio || 0), 0));
  protected over = computed(() => this.total() > 100);
  // Certificate is now mandatory alongside Content — per the business ask,
  // it was previously the only optional cell besides Brand/Prefix/Postfix.
  protected incompleteRows = computed(() =>
    this.rows().some((r) => r.fiberOid == null || r.certificateOid == null || !(r.ratio > 0)),
  );
  protected showTable = computed(() => this.mode() === 'new' || !!this.masterOid());
  /** A picked master is shown exactly as approved; it is changed through
   *  its own workflow, not from inside an item. */
  protected readOnly = computed(() => this.mode() === 'existing');

  // ── Lookups ───────────────────────────────────────────────────────────
  // Certificate and Brand come from the shared content-component LOV
  // endpoint (approved values only). Content reuses the field's own LOV
  // (/core/fibers) so the option list matches what Master data shows.
  // Both are only ever read in "new" mode's editable cells.
  private certificatesRes = resource({
    loader: () => this.componentLovs.list('CERTIFICATE', { isActive: true }),
  });
  protected certificates = computed<ContentComponentLov[]>(() => this.certificatesRes.value() ?? []);

  // Brand now depends on which Content (fiber) a row has — the endpoint
  // restricts results to workbook-mapped brands for that fiber, so one
  // shared list no longer makes sense with multiple rows each possibly
  // choosing a different Content value. Fetched lazily per distinct
  // fiberOid encountered across the table, cached so re-rendering or a
  // second row picking the same Content doesn't refetch.
  private brandsCache = signal<Map<number, ContentComponentLov[]>>(new Map());
  private brandsFetching = new Set<number>();

  constructor() {
    // A new result set starts the highlight from the top again.
    effect(() => {
      this.options();
      this.highlightIndex.set(0);
    });

    // Keeps the highlighted row in view as the arrows move it past the
    // edge of the list's own scroll (same as DynamicField's dropdowns).
    effect(() => {
      const idx = this.highlightIndex();
      const menu = this.menuEl()?.nativeElement;
      if (!menu) return;
      setTimeout(() => menu.querySelectorAll<HTMLElement>('.cm__option')[idx]?.scrollIntoView({ block: 'nearest' }), 0);
    });

    effect(() => {
      const fiberOids = new Set(
        this.rows()
          .map((r) => r.fiberOid)
          .filter((oid): oid is number => oid != null),
      );
      for (const oid of fiberOids) {
        if (this.brandsCache().has(oid) || this.brandsFetching.has(oid)) continue;
        this.brandsFetching.add(oid);
        this.componentLovs
          .list('BRAND', { isActive: true, oidFiber: oid })
          .then((list) => this.brandsCache.update((m) => new Map(m).set(oid, list)))
          .catch(() => this.brandsCache.update((m) => new Map(m).set(oid, [])))
          .finally(() => this.brandsFetching.delete(oid));
      }
    });
  }

  protected brandsFor(fiberOid: number | undefined): ContentComponentLov[] {
    if (fiberOid == null) return [];
    return this.brandsCache().get(fiberOid) ?? [];
  }

  private fiberOptions = this.lov.options(
    computed(() => this.field().lov?.key),
    computed(() => this.store.lovParams(this.field()), { equal: paramsEqual }),
  );
  protected fibers = computed<LovOption[]>(() => this.fiberOptions.value() ?? []);

  /**
   * "Use existing" reads from one of two catalogs, chosen by the field:
   * Oracle's content masters, or Datatex's BCP lookup. Both resolve to the
   * same option shape and the same read-only breakdown, so everything
   * downstream is source-agnostic.
   */
  protected existingSource = computed(() => this.field().existingSource ?? 'contentMaster');

  private mastersRes = resource<ContentMaster[], string | null>({
    params: () => (this.existingSource() === 'contentMaster' ? this.querySearch() : null),
    loader: ({ params }) =>
      params == null ? Promise.resolve([]) : this.contentMasters.search(params || undefined),
  });

  // BCP is a UGG lookup like every other Apparel attribute, so it goes
  // through the same itemTypeCode-scoped, search-gated path -- hence the
  // synthetic FieldDef standing in for the BCP field this control replaced.
  private bcpField = computed<FieldDef>(() => ({
    ...this.field(),
    key: `${this.field().key}Bcp`,
    lov: { key: 'BCP', strategy: 'searchable' },
  }));
  private bcpRes = this.lov.options(
    computed(() => (this.existingSource() === 'bcp' ? 'BCP' : undefined)),
    computed(() => this.store.lovParams(this.bcpField()), { equal: paramsEqual }),
    this.querySearch,
  );

  protected options = computed<ExistingOption[]>(() => {
    if (this.existingSource() === 'bcp') {
      return (this.bcpRes.value() ?? []).map((o) => ({
        id: o.code ?? o.value,
        label: o.label,
        code: o.meta?.['lookupCode'] != null ? String(o.meta['lookupCode']) : undefined,
      }));
    }
    // The backend search matches anywhere in the master; a typed search
    // here is a prefix search ("COTTON" lists names starting with COTTON).
    const q = this.querySearch().trim().toLowerCase();
    return (this.mastersRes.value() ?? [])
      .map((m) => ({
        id: m.oid,
        label: this.masterName(m),
        meta: `${m.components.length} component${m.components.length === 1 ? '' : 's'}`,
        components: m.components,
      }))
      .filter((o) => !q || o.label.toLowerCase().startsWith(q));
  });

  protected optionsLoading = computed(() =>
    this.existingSource() === 'bcp' ? this.bcpRes.isLoading() : this.mastersRes.isLoading(),
  );

  protected searchPlaceholder = computed(() =>
    this.existingSource() === 'bcp'
      ? 'Type 2+ chars to search blend composition…'
      : 'Search existing content…',
  );

  protected emptyHint = computed(() =>
    this.existingSource() === 'bcp' && this.search().length < 2
      ? 'Type to search…'
      : 'No matching content',
  );

  // -- Template helpers -------------------------------------------------
  protected asInput = (e: Event) => e.target as HTMLInputElement;
  protected asSelect = (e: Event) => e.target as HTMLSelectElement;

  protected lovLabel(o: ContentComponentLov): string {
    return o.lovCode;
  }

  /** Why row 0's ratio is disabled -- worded differently for the one-row
   *  case, where there is nothing else in the table to have balanced it. */
  protected ratioTitle(i: number): string {
    if (i !== 0) return '';
    return this.rows().length > 1
      ? 'Balances automatically to whatever the other rows leave'
      : 'Always 100% — this is the only component';
  }

  /** A master's own description, falling back to the breakdown it holds --
   *  some rows come back with no description at all, and "Content 4821" on
   *  its own is not something anyone can pick from. */
  private masterName(m: ContentMaster): string {
    if (m.description) return m.description;
    if (m.canonicalKey) return m.canonicalKey;
    const parts = (m.components ?? [])
      .map((c) => [c.certificateOriginal, c.brandOriginal, c.prefixOriginal, c.fiberOriginal, c.postfixOriginal]
        .filter((p) => p != null && String(p).trim() !== '')
        .join(' '))
      .filter(Boolean);
    return parts.length ? parts.join(' / ') : `Content ${m.oid}`;
  }

  protected onSearchInput(value: string): void {
    this.search.set(value);
    this.focused.set(true);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.querySearch.set(value), 300);
  }

  protected closeSoon(): void {
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => this.focused.set(false), 150);
  }

  /**
   *  ↓ / ↑        open the list, then move the highlight (wraps)
   *  Home / End   first / last option
   *  Enter        pick the highlighted option
   *  Esc          close the list, keep focus here
   */
  protected onKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey) return; // Ctrl+Enter is the wizard's Continue
    const list = this.options();
    const open = this.focused();
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault();
        if (!open) {
          this.focused.set(true);
          return;
        }
        if (list.length) {
          const d = event.key === 'ArrowDown' ? 1 : -1;
          this.highlightIndex.update((i) => (i + d + list.length) % list.length);
        }
        return;
      case 'Home':
      case 'End':
        if (!open || !list.length) return;
        event.preventDefault();
        this.highlightIndex.set(event.key === 'Home' ? 0 : list.length - 1);
        return;
      case 'Enter': {
        if (!open) return;
        const chosen = list[this.highlightIndex()];
        if (chosen) {
          event.preventDefault();
          void this.pick(chosen);
        }
        return;
      }
      case 'Escape':
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          this.focused.set(false);
        }
        return;
    }
  }

  /** Cancels a close still pending from a blur a moment ago. */
  protected onFocus(): void {
    clearTimeout(this.closeTimer);
    this.focused.set(true);
  }

  /**
   * Refetches every list this control reads -- Content, Certificate, Brand
   * and the existing-content catalog -- so values approved in Master Data
   * after the step was opened show up without reloading the wizard. Rows
   * already in the table keep their selections; only the options refresh.
   */
  protected refreshing = signal(false);

  protected async refreshLists(): Promise<void> {
    if (this.refreshing()) return;
    // Oracle forms: import content from Oracle first, so masters added or
    // approved there are in MDM's tables before the lists reload. Best
    // effort -- a failed import still reloads what's already local.
    if (this.existingSource() === 'contentMaster') {
      this.refreshing.set(true);
      try {
        await this.erp.importSegment(LOV_IMPORT_PATHS['content']);
      } catch (err) {
        this.loadError.set(
          `Couldn't sync content from Oracle (${err instanceof Error ? err.message : 'request failed'}) — showing what's already in MDM.`,
        );
      } finally {
        this.refreshing.set(false);
      }
    }
    this.fiberOptions.reload();
    this.certificatesRes.reload();
    this.mastersRes.reload();
    this.bcpRes.reload();
    // Brands are cached per fiber; emptying the cache makes the effect in
    // the constructor fetch them again for every fiber in the table.
    this.brandsCache.set(new Map());
  }

  // ── Mode / master selection ───────────────────────────────────────────
  protected setMode(mode: 'new' | 'existing'): void {
    this.loadError.set(null);
    if (this.mode() === mode) return;
    this.store.setValue(this.modeKey(), mode);
    // Switching modes always starts from an empty table: carrying a
    // master's rows into "new" would silently detach them from the master
    // they came from, and vice versa.
    this.store.setValue(this.field().key, []);
    this.clearMasterRefs();
  }

  /**
   * Fills the table from the picked breakdown. Content masters arrive with
   * their components already attached; a BCP carries only its oid, so its
   * breakdown is fetched. Either way the rows land read-only (bar Ratio,
   * which stays editable) and the oid is what gets submitted.
   *
   * Routed through commit() rather than a bare store write so the same
   * balancing rule applies here as everywhere else the table changes: a
   * single-component breakdown is forced to 100%. Writing the rows
   * straight from the server used to skip that — an approved master whose
   * one component wasn't already stored at exactly 100 (or simply at 0,
   * the common case) landed on screen disabled and short of 100%, with no
   * way for the user to fix it.
   */
  protected async pick(o: ExistingOption): Promise<void> {
    this.store.setValue(this.oidKey(), o.id);
    this.store.setValue(this.labelKey(), o.label);
    this.store.setValue(this.codeKey(), o.code ?? '');
    this.search.set('');
    this.querySearch.set('');
    this.focused.set(false);
    this.loadError.set(null);

    if (o.components) {
      this.commit(toRows(o.components));
      return;
    }

    this.store.setValue(this.field().key, []);
    this.rowsLoading.set(true);
    try {
      if (!o.code) throw new Error('missing BCP code');
      const components = await this.bcps.components(Number(o.id), o.code);
      this.commit(toRows(components));
    } catch (err) {
      this.loadError.set(
        err instanceof ApiError
          ? err.detail?.detail || err.message
          : 'Could not load the breakdown for this blend composition.',
      );
    } finally {
      this.rowsLoading.set(false);
    }
  }

  protected clearMaster(): void {
    this.store.setValue(this.field().key, []);
    this.clearMasterRefs();
    this.loadError.set(null);
  }

  private clearMasterRefs(): void {
    this.store.setValue(this.oidKey(), '');
    this.store.setValue(this.labelKey(), '');
    this.store.setValue(this.codeKey(), '');
  }

  // ── Row editing ("new" mode only) ─────────────────────────────────────
  protected addRow(): void {
    if (this.rows().length >= MAX_COMPONENTS) return;
    this.commit([...this.rows(), { ratio: 0, prefix: '', postfix: '' }]);
  }

  protected removeRow(index: number): void {
    this.commit(this.rows().filter((_, i) => i !== index));
  }

  protected setCertificate(index: number, value: string): void {
    const match = this.certificates().find((o) => String(o.oid) === value);
    this.patch(index, {
      certificateOid: match?.oid,
      certificateLabel: match ? match.lovCode : undefined,
    });
  }

  protected setBrand(index: number, value: string): void {
    const row = this.rows()[index];
    const match = this.brandsFor(row?.fiberOid).find((o) => String(o.oid) === value);
    this.patch(index, { brandOid: match?.oid, brandLabel: match ? match.lovCode : undefined });
  }

  protected setFiber(index: number, value: string): void {
    const match = this.fibers().find((o) => o.code === value);
    // Brand options are scoped to the Content/fiber chosen, so a Brand
    // picked under the previous Content no longer applies once it changes.
    this.patch(index, {
      fiberOid: match?.code ? Number(match.code) : undefined,
      fiberLabel: match?.label,
      brandOid: undefined,
      brandLabel: undefined,
    });
  }

  protected setText(index: number, key: 'prefix' | 'postfix', value: string): void {
    this.patch(index, { [key]: value });
  }

  protected setRatio(index: number, ratio: number): void {
    this.patch(index, { ratio: Number.isFinite(ratio) ? ratio : 0 });
  }

  private patch(index: number, patch: Partial<ContentComponentRow>): void {
    this.commit(this.rows().map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  /**
   * Row 0 absorbs whatever the other rows do not claim, so the table always
   * totals exactly 100 — one row is the whole content, adding a row takes
   * its share out of row 0, and removing one gives that share back. Row 0's
   * own input is disabled in the template, so an edit is never to it.
   */
  private commit(rows: ContentComponentRow[]): void {
    this.store.setValue(this.field().key, this.balanced(rows));
  }

  private balanced(rows: ContentComponentRow[]): ContentComponentRow[] {
    if (!rows.length) return rows;
    if (rows.length === 1) return [{ ...rows[0], ratio: 100 }];
    const rest = rows.slice(1).reduce((s, r) => s + (r.ratio || 0), 0);
    return [{ ...rows[0], ratio: Math.max(0, 100 - rest) }, ...rows.slice(1)];
  }
}
