import { Component, computed, effect, inject, input, signal, viewChild, ElementRef } from '@angular/core';
import { uppercaseInPlace } from '../../../shared/uppercase-input';
import { CdkConnectedOverlay, CdkOverlayOrigin, Overlay } from '@angular/cdk/overlay';
import { Lov, paramsEqual } from '../lov';
import { ErpSync, LOV_IMPORT_PATHS } from '../../system/erp-sync';
import { SourceContext } from '../../../core/auth/source-context';
import { WizardStore } from '../wizard-store';
import { FieldDef, LovOption } from '../wizard.types';
import { CompositionField } from '../composition-field/composition-field';
import { ContentMasterField } from '../content-master-field/content-master-field';
import { HsCodeField } from '../hs-code-field/hs-code-field';
import { RecipeCodeField } from '../recipe-code-field/recipe-code-field';
import { YarnSearchField } from '../yarn-search-field/yarn-search-field';

@Component({
  selector: 'app-dynamic-field',
  imports: [CompositionField, ContentMasterField, HsCodeField, RecipeCodeField, YarnSearchField, CdkConnectedOverlay, CdkOverlayOrigin],
  styleUrl: './dynamic-field.scss',
  template: `
    @let f = field();
    <label class="df__label">
      {{ f.label }}
      @if (f.required) { <span class="df__req">•</span> }
      @if (locked()) { <span class="df__lock">auto</span> }
    </label>

    @switch (f.control) {
      @case ('select') {
        @if (locked()) {
          <div class="df__control df__control--static">{{ selectedLabel() }}</div>
        } @else {
          <div class="df__controlRow">
            <input
              #trigger
              cdkOverlayOrigin
              #origin="cdkOverlayOrigin"
              class="df__control"
              role="combobox"
              aria-autocomplete="list"
              [attr.aria-expanded]="selectOpen()"
              [value]="selectTyped() ? selectFilter() : selectedLabel()"
              [placeholder]="f.placeholder ?? 'Select…'"
              (focus)="onSelectFocus($event)"
              (click)="onSelectClick($event)"
              (blur)="closeSelectSoon()"
              (input)="onSelectFilter(asInput($event).value)"
              (keydown)="onSelectKey($event)"
            />
            @if (selectedLabel()) {
              <button type="button" class="df__refresh df__clear" title="Clear selection" aria-label="Clear selection" (click)="clearValue()">&#10005;</button>
            }
            <button
              type="button"
              class="df__refresh"
              [class.df__refresh--busy]="refreshing()"
              [disabled]="refreshing()"
              [title]="refreshTitle()"
              [attr.aria-label]="refreshTitle()"
              (click)="refreshOptions()"
            >&#8635;</button>
          </div>

          <ng-template
            cdkConnectedOverlay
            [cdkConnectedOverlayOrigin]="origin"
            [cdkConnectedOverlayOpen]="selectOpen()"
            [cdkConnectedOverlayWidth]="triggerWidth()"
            [cdkConnectedOverlayPositions]="overlayPositions"
            [cdkConnectedOverlayViewportMargin]="8"
            [cdkConnectedOverlayScrollStrategy]="scrollStrategy"
            (detach)="selectOpen.set(false)"
          >
            <div class="df__menu" role="listbox" #menu>
              @for (o of filteredOptions(); track o.code ?? o.value; let i = $index) {
                <button
                  type="button"
                  class="df__option"
                  role="option"
                  [attr.aria-selected]="isSelected(o)"
                  [class.df__option--on]="isSelected(o)"
                  [class.df__option--hl]="i === highlightIndex()"
                  (mouseenter)="highlightIndex.set(i)"
                  (mousedown)="$event.preventDefault(); pickSelect(o)"
                >{{ o.label }}</button>
              } @empty {
                <div class="df__empty">{{ options().length ? 'No matches' : 'Loading…' }}</div>
              }
            </div>
          </ng-template>
        }
      }
      @case ('radio') {
        <div class="df__pills" (keydown)="onRadioKey($event)">
          @for (o of options(); track o.code ?? o.value) {
            <button type="button" class="df__pill" [class.df__pill--on]="isSelected(o)" (click)="setFromOption(o)">{{ o.label }}</button>
          }
        </div>
      }
      @case ('toggle') {
        <label class="df__toggle">
          <input type="checkbox" [checked]="!!value()" (change)="set(asInput($event).checked)" />
          <span>{{ value() ? 'Yes' : 'No' }}</span>
        </label>
      }
      @case ('text') {
        <input class="df__control" [value]="(value() ?? '') + ''" [placeholder]="f.placeholder ?? ''" (input)="setUpper(asInput($event))" />
      }
      @case ('typeahead') {
        @if (value()) {
          <div class="df__chosen">
            <span>{{ value() }}</span>
            <button type="button" (click)="clearValue()" aria-label="Clear">&#10005;</button>
          </div>
        } @else {
          <div class="df__controlRow">
            <input
              #trigger
              cdkOverlayOrigin
              #origin="cdkOverlayOrigin"
              class="df__control"
              [value]="search()"
              [placeholder]="f.placeholder ?? 'Search…'"
              (focus)="onFocus()"
              (click)="onFocus()"
              (blur)="closeSoon()"
              (input)="onSearchInput(asInput($event).value)"
              (keydown)="onListKey($event, 'typeahead')"
            />
            <button
              type="button"
              class="df__refresh"
              [class.df__refresh--busy]="refreshing()"
              [disabled]="refreshing()"
              [title]="refreshTitle()"
              [attr.aria-label]="refreshTitle()"
              (click)="refreshOptions()"
            >&#8635;</button>
          </div>

          <ng-template
            cdkConnectedOverlay
            [cdkConnectedOverlayOrigin]="origin"
            [cdkConnectedOverlayOpen]="focused()"
            [cdkConnectedOverlayWidth]="triggerWidth()"
            [cdkConnectedOverlayPositions]="overlayPositions"
            [cdkConnectedOverlayViewportMargin]="8"
            [cdkConnectedOverlayScrollStrategy]="scrollStrategy"
            (detach)="focused.set(false)"
          >
            <div class="df__menu" #menu>
              @for (o of options(); track o.code ?? o.value; let i = $index) {
                <button type="button" class="df__option" [class.df__option--hl]="i === highlightIndex()" (mouseenter)="highlightIndex.set(i)" (mousedown)="$event.preventDefault(); pick(o)">{{ o.label }}</button>
              } @empty {
                <div class="df__empty">{{ search().length ? 'No matches' : 'Type to search…' }}</div>
              }
            </div>
          </ng-template>
        }
      }
      @case ('multiselect') {
        @if (multiChosen().length) {
          <div class="df__multiChosen">
            @for (o of multiChosen(); track o.code ?? o.value) {
              <span class="df__chip df__chip--on">
                {{ o.label }}
                <button type="button" (click)="removeMulti(o)" aria-label="Remove">&#10005;</button>
              </span>
            }
          </div>
        }
        <div class="df__controlRow">
          <input
            #trigger
            cdkOverlayOrigin
            #origin="cdkOverlayOrigin"
            class="df__control"
            [value]="search()"
            [placeholder]="f.placeholder ?? 'Search…'"
            (focus)="onFocus()"
              (click)="onFocus()"
            (blur)="closeSoon()"
            (input)="onSearchInput(asInput($event).value)"
            (keydown)="onListKey($event, 'multiselect')"
          />
          <button
              type="button"
              class="df__refresh"
              [class.df__refresh--busy]="refreshing()"
              [disabled]="refreshing()"
              [title]="refreshTitle()"
              [attr.aria-label]="refreshTitle()"
              (click)="refreshOptions()"
            >&#8635;</button>
        </div>

        <ng-template
          cdkConnectedOverlay
          [cdkConnectedOverlayOrigin]="origin"
          [cdkConnectedOverlayOpen]="focused()"
          [cdkConnectedOverlayWidth]="triggerWidth()"
          [cdkConnectedOverlayPositions]="overlayPositions"
          [cdkConnectedOverlayViewportMargin]="8"
            [cdkConnectedOverlayScrollStrategy]="scrollStrategy"
            (detach)="focused.set(false)"
        >
          <div class="df__menu" #menu>
            @for (o of multiAvailable(); track o.code ?? o.value; let i = $index) {
              <button type="button" class="df__option" [class.df__option--hl]="i === highlightIndex()" (mouseenter)="highlightIndex.set(i)" (mousedown)="$event.preventDefault(); addMulti(o)">{{ o.label }}</button>
            } @empty {
              <div class="df__empty">{{ search().length ? 'No matches' : 'Type to search…' }}</div>
            }
          </div>
        </ng-template>
      }
      @case ('composition') {
        <app-composition-field [field]="f" />
      }
      @case ('contentMaster') {
        <app-content-master-field [field]="f" />
      }
      @case ('hscode') {
        <app-hs-code-field [field]="f" />
      }
      @case ('recipecode') {
        <app-recipe-code-field [field]="f" />
      }
      @case ('yarnSearch') {
        <app-yarn-search-field [field]="f" />
      }
    }
    @if (refreshNote()) {
      <p class="df__refreshNote">{{ refreshNote() }}</p>
    }
  `,
})
export class DynamicField {
  field = input.required<FieldDef>();

  private store = inject(WizardStore);
  private lov = inject(Lov);
  private erp = inject(ErpSync);
  private sourceCtx = inject(SourceContext);

  protected search = signal(''); // bound to the input's value — updates on every keystroke
  protected querySearch = signal(''); // debounced — this is what triggers the LOV fetch
  protected focused = signal(false);

  // 'select' is a filterable combobox rather than a native <select>, so long
  // attribute LOVs (Buyer, Claim, Process, Shade tag…) can be typed at — the
  // UAT ask was "search option, same as shade".
  //
  // Deliberately NOT wired to querySearch: filtering happens locally over
  // the options already loaded, so no extra LOV request is made and the
  // request params stay exactly what they were. Picking an option calls the
  // same store.setValue(key, o.value, o) the old <select> did, so the stored
  // value and its <key>Code companion — i.e. everything that reaches the
  // API — are unchanged.
  protected selectOpen = signal(false);
  protected selectFilter = signal('');
  // Whether the user has typed since the list opened. Until they do, the
  // input keeps showing the chosen value and the list is unfiltered --
  // opening used to blank the input to an empty filter, which read as the
  // value having been deselected every time a filled field was revisited.
  protected selectTyped = signal(false);

  // Keyboard-highlighted row in whichever dropdown is currently open — only
  // one @case block (and so only one dropdown) is ever active per instance,
  // so one signal covers select/typeahead/multiselect all the same way.
  protected highlightIndex = signal(0);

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
  // The dropdown panel — portaled into the CDK overlay container (end of
  // <body>), but still reachable as a view query since Angular tracks it
  // through the component's own view hierarchy regardless of where the
  // portal renders it in the DOM. Only one @case's menu is ever actually
  // instantiated at a time (the control type is fixed per field instance),
  // so one query covers select/typeahead/multiselect alike.
  private menuEl = viewChild<ElementRef<HTMLElement>>('menu');
  private hostEl: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;

  // Overlay opens below, flips above if no room — CDK handles this automatically
  protected readonly overlayPositions = [
    { originX: 'start' as const, originY: 'bottom' as const, overlayX: 'start' as const, overlayY: 'top' as const, offsetY: 4 },
    { originX: 'start' as const, originY: 'top' as const, overlayX: 'start' as const, overlayY: 'bottom' as const, offsetY: -4 },
  ];

  protected triggerWidth = computed(() => {
    // Recomputed lazily; overlay reads it when opening
    const el = this.trigger()?.nativeElement;
    return el ? el.getBoundingClientRect().width : 300;
  });

  protected locked = computed(() => this.store.isLocked(this.field().key));

  /** Label for the current value. Falls back to the raw stored value when no
   *  option matches it — values copied from a source yarn (Dyed) are set
   *  without a LovOption, and options may not have loaded yet. */
  protected selectedLabel = computed<string>(() => {
    const v = this.value();
    if (v == null || v === '') return '';
    const match = this.options().find((o) => o.value === v);
    return match?.label ?? String(v);
  });

  protected filteredOptions = computed<LovOption[]>(() => {
    const q = this.selectTyped() ? this.selectFilter().trim().toLowerCase() : '';
    const all = this.options();
    if (!q) return all;
    return all.filter((o) => o.label.toLowerCase().startsWith(q) || o.value.toLowerCase().startsWith(q));
  });
  protected value = computed(() => {
    const k = this.field().key;
    return this.locked() ? this.store.lockedValue(k) : this.store.value(k);
  });

  // multiselect stores the full LovOption (not just the value string) so
  // chosen chips keep their label even after the LOV is re-fetched with a
  // narrower search — with search-gated fields, a previously chosen item
  // may not appear in the current options() result at all.
  protected multiChosen = computed<LovOption[]>(() => (this.value() as LovOption[]) ?? []);
  // Matched on oid where there is one: some lookups hold two rows with the
  // same description, and matching by text hid both when one was chosen.
  protected multiAvailable = computed<LovOption[]>(() => {
    const chosen = new Set(this.multiChosen().map((o) => o.code ?? o.value));
    return this.options().filter((o) => !chosen.has(o.code ?? o.value));
  });

  /**
   * Whether an option is the one stored in this field. Lookups can hold
   * two rows with the same description (Datatex's YCS has "150/48/1"
   * twice), so where the store has the picked row's oid (the <key>Code
   * companion) that decides it; text equality is the fallback for values
   * set without one.
   */
  protected isSelected(o: LovOption): boolean {
    if (o.value !== this.value()) return false;
    const code = this.store.value(`${this.field().key}Code`);
    return code == null || code === '' || o.code == null || String(o.code) === String(code);
  }

  protected optionsRes = this.lov.options(
    computed(() => this.field().lov?.key),
    computed(() => this.store.lovParams(this.field()), { equal: paramsEqual }),
    this.querySearch,
  );
  // Server-side search (typeahead/multiselect) matches loosely — e.g.
  // searching "20/1" can come back with results that merely contain its
  // characters scattered around, not "20/1" itself. Until that's fixed
  // backend-side, re-narrow here to a strict prefix match on the label —
  // only options that actually START with the typed text. `select` never
  // sets querySearch (see its own comment above), so this is a no-op for
  // that control; it has its own equivalent narrowing in filteredOptions().
  protected options = computed<LovOption[]>(() => {
    const raw = this.rawOptions();
    const q = this.querySearch().trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((o) => o.label.toLowerCase().startsWith(q));
  });

  /** allowValues/excludeValues applied once, before either control's own
   *  search narrowing — a hard scope (e.g. Process limited to ACV/DCV/SCV),
   *  not something the user's typing should be able to widen past. */
  protected rawOptions = computed<LovOption[]>(() => {
    const all = this.optionsRes.value() ?? [];
    const f = this.field();
    if (f.allowValues?.length) {
      const allow = new Set(f.allowValues.map((v) => v.toUpperCase()));
      return all.filter((o) => allow.has(o.label.toUpperCase()) || allow.has(o.value.toUpperCase()));
    }
    if (f.excludeValues?.length) {
      const exclude = new Set(f.excludeValues.map((v) => v.toUpperCase()));
      return all.filter((o) => !exclude.has(o.label.toUpperCase()) && !exclude.has(o.value.toUpperCase()));
    }
    return all;
  });

  private defaultApplied = false;
  private singleApplied = false;

  constructor() {
    // Keeps the keyboard-highlighted option visible as Up/Down moves past
    // the edge of the dropdown's own scroll — previously the highlight
    // moved but the list didn't scroll with it, so once the list had more
    // rows than fit, arrowing past the visible area highlighted a row the
    // user couldn't see at all.
    effect(() => {
      const idx = this.highlightIndex();
      const menu = this.menuEl()?.nativeElement;
      if (!menu) return;
      setTimeout(() => {
        const btn = menu.querySelectorAll<HTMLElement>('.df__option')[idx];
        btn?.scrollIntoView({ block: 'nearest' });
      }, 0);
    });

    // Pre-selects field.defaultValue once its lov's options load, if the
    // field is still empty. Unlike a `derive` lock, this is a one-time fill
    // — the user can change it afterward, and it never overrides a value
    // that's already set (e.g. loaded from an existing draft).
    effect(() => {
      const def = this.field().defaultValue;
      if (!def || this.defaultApplied) return;
      if (this.value() != null && this.value() !== '') {
        this.defaultApplied = true;
        return;
      }
      const match = this.options().find((o) => o.value === def)
        ?? this.options().find((o) => String(o.value).trim().toLowerCase() === def.toLowerCase());
      if (!match) return; // not loaded yet (or genuinely absent) — try again next tick
      this.defaultApplied = true;
      this.store.setValue(this.field().key, match.value, match);
    });

    // Same one-time fill, for fields whose list the backend has already
    // narrowed to a single configured value.
    effect(() => {
      if (!this.field().autoSelectSingle || this.singleApplied) return;
      if (this.value() != null && this.value() !== '') {
        this.singleApplied = true;
        return;
      }
      const opts = this.options();
      if (opts.length !== 1) return;
      this.singleApplied = true;
      this.store.setValue(this.field().key, opts[0].value, opts[0]);
    });
  }

  protected asInput = (e: Event) => e.target as HTMLInputElement;

  /**
   * The field's ⟳: brings in values added or approved since the step was
   * opened, without reloading the wizard or losing anything already filled.
   *
   * On the Oracle forms a new or approved value only appears in the LOV
   * endpoints once it has been imported from Oracle into MDM's tables (the
   * same "Sync from Oracle" Master Data offers), so the field's segment is
   * imported first and the list reloaded after. A failed import still
   * reloads — whatever is already local is shown — and says so under the
   * field. Datatex values are local already: their refresh is the reload.
   */
  protected refreshing = signal(false);
  protected refreshNote = signal<string | null>(null);

  private importPath = computed(() => {
    const key = this.field().lov?.key;
    if (!key || this.sourceCtx.active() !== 'oracle') return null;
    return LOV_IMPORT_PATHS[key] ?? null;
  });

  protected refreshTitle = computed(() =>
    this.refreshing()
      ? 'Syncing from Oracle…'
      : this.importPath()
        ? 'Sync from Oracle and refresh this list'
        : 'Refresh this list',
  );

  protected async refreshOptions(): Promise<void> {
    if (this.refreshing()) return;
    this.refreshNote.set(null);
    const path = this.importPath();
    if (path) {
      this.refreshing.set(true);
      try {
        await this.erp.importSegment(path);
      } catch (err) {
        this.refreshNote.set(
          `Couldn't sync from Oracle (${err instanceof Error ? err.message : 'request failed'}) — showing the values already in MDM.`,
        );
      } finally {
        this.refreshing.set(false);
      }
    }
    this.optionsRes.reload();
  }

  /** The item-wizard's uppercase-everything-typed convention (master data
   *  LOVs already do this) extended to the wizard's own free-text fields —
   *  PREFIX/POSTFIX, TPI/Draft, Additional Info, etc. */
  protected setUpper(el: HTMLInputElement): void {
    this.set(uppercaseInPlace(el));
  }

  // 300ms after typing stops before the LOV actually re-fetches. `search`
  // itself updates immediately so the input never looks laggy.
  protected onSearchInput(value: string): void {
    // Typing always shows the list. After a pick the list closes while the
    // input keeps focus, so no focus event is coming to reopen it -- this
    // was why a second color could be searched for (the request went out)
    // but its results never appeared.
    this.focused.set(true);
    this.search.set(value);
    this.highlightIndex.set(0);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.querySearch.set(value), 300);
  }

  protected clearValue(): void {
    this.store.setValue(this.field().key, null);
    this.refocus();
  }

  protected set(val: unknown): void {
    this.store.setValue(this.field().key, val);
  }

  protected openSelect(): void {
    this.selectFilter.set('');
    this.selectTyped.set(false);
    // Start on the current value, so arrows move from it rather than from
    // the top of the list.
    const cur = this.filteredOptions().findIndex((o) => this.isSelected(o));
    this.highlightIndex.set(cur >= 0 ? cur : 0);
    this.selectOpen.set(true);
  }

  protected onSelectFilter(value: string): void {
    this.selectFilter.set(value);
    this.selectTyped.set(true);
    this.highlightIndex.set(0);
  }

  protected closeSelectSoon(): void {
    // Same delay the typeahead uses. Options take their click on mousedown
    // with preventDefault, so picking one never blurs the input; this only
    // runs when focus genuinely leaves the field.
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => {
      this.selectOpen.set(false);
      this.selectFilter.set('');
      this.selectTyped.set(false);
    }, 150);
  }

  /** Focus opens the list and cancels any close still pending from a
   *  blur a moment ago — otherwise that timer would shut the list right
   *  after it opened (the "flickers twice" report). */
  protected onSelectFocus(event?: FocusEvent): void {
    clearTimeout(this.closeTimer);
    this.openSelect();
    // The chosen value stays in the input; selecting it means typing
    // replaces it in one go (a search), while Tab/Esc/clicking away
    // leaves it exactly as it was.
    const el = event?.target as HTMLInputElement | undefined;
    setTimeout(() => el?.select(), 0);
  }

  /** A click after the focus above would drop the caret into the text and
   *  undo its selection, so it selects again while nothing is typed. */
  protected onSelectClick(event: MouseEvent): void {
    if (!this.selectOpen()) this.openSelect();
    if (!this.selectTyped()) (event.target as HTMLInputElement).select();
  }

  protected onFocus(): void {
    clearTimeout(this.closeTimer);
    this.focused.set(true);
  }

  // Identical write to the old native-select handler: the option's `value`
  // is stored, and the option itself carries its `code` into the <key>Code
  // companion field. Nothing about the outgoing payload changes.
  // refocusAfter=false when the pick happens on Tab: focus is already on
  // its way to the next field and must not be pulled back.
  protected pickSelect(o: LovOption, refocusAfter = true): void {
    this.store.setValue(this.field().key, o.value, o);
    this.selectOpen.set(false);
    this.selectFilter.set('');
    this.selectTyped.set(false);
    if (refocusAfter) this.refocus();
  }

  /**
   * Keyboard handling for the filterable select.
   *
   * Enter used to pick and then blur the input; the refocus that follows
   * every pick put focus straight back, which reopened the list — the
   * "flicks and reopens, value only shows after Tab" report. Picking now
   * keeps focus on the field with the list closed, so the chosen value is
   * shown at once and Tab carries on from here.
   *
   *  Enter        list open: pick the highlighted option · closed: open it
   *  Tab          with a search typed: pick the highlighted match, then move on
   *  ↓ / ↑        open the list, then move the highlight (wraps)
   *  Home / End, PgUp / PgDn   jump within the open list
   *  Esc          close the list, keep focus on the field
   *  Delete, or Backspace while closed   clear the value
   *  any typing   opens the list filtered to what's typed
   *
   * Ctrl/⌘ combinations are left alone (Ctrl+Enter is the wizard's
   * Continue).
   */
  protected onSelectKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey) return;
    const open = this.selectOpen();
    const opts = this.filteredOptions();

    switch (event.key) {
      case 'Escape':
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          this.selectOpen.set(false);
          this.selectFilter.set('');
          this.selectTyped.set(false);
        }
        return;
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        if (!open) {
          this.openSelect();
          return;
        }
        if (opts.length) {
          const d = event.key === 'ArrowDown' ? 1 : -1;
          this.highlightIndex.update((i) => (i + d + opts.length) % opts.length);
        }
        return;
      }
      case 'Home':
      case 'End':
      case 'PageUp':
      case 'PageDown':
        if (!open || !opts.length) return;
        event.preventDefault();
        this.highlightIndex.update((i) =>
          event.key === 'Home' ? 0
          : event.key === 'End' ? opts.length - 1
          : event.key === 'PageUp' ? Math.max(0, i - 8)
          : Math.min(opts.length - 1, i + 8),
        );
        return;
      case 'Enter':
        event.preventDefault();
        if (!open) {
          this.openSelect();
          return;
        }
        {
          const chosen = opts[this.highlightIndex()] ?? opts[0];
          if (chosen) this.pickSelect(chosen);
        }
        return;
      case 'Tab':
        // Picks only when the user has typed a search — tabbing through a
        // field without typing never changes its value.
        if (open && this.selectTyped() && this.selectFilter().trim() && opts.length) {
          this.pickSelect(opts[this.highlightIndex()] ?? opts[0], false);
        }
        return; // focus moves on as normal
      case 'Delete':
        if (!open || !this.selectTyped() || !this.selectFilter()) {
          event.preventDefault();
          this.clearSelectValue();
        }
        return;
      case 'Backspace':
        if (!open && this.value() != null && this.value() !== '') {
          event.preventDefault();
          this.clearSelectValue();
        }
        return;
    }
    // Only typing opens the list — Shift, Tab and the like used to open it
    // too, which flashed the menu while tabbing past.
    if (event.key.length === 1 && !event.altKey && !this.selectTyped()) {
      // The first character typed starts a search over the chosen value
      // rather than being appended to it.
      (event.target as HTMLInputElement).select();
      if (!open) this.openSelect();
    }
  }

  /** Keyboard clear for the select (same effect as its ✕), keeping focus
   *  here and the list closed. */
  private clearSelectValue(): void {
    if (this.locked()) return;
    this.store.setValue(this.field().key, null);
    this.selectOpen.set(false);
    this.selectFilter.set('');
    this.selectTyped.set(false);
  }

  /** Keyboard handling for the typeahead and multiselect search fields —
   *  same keys as onSelectKey, picking through pick() / addMulti(). In a
   *  multiselect, Backspace in an empty search removes the last chip. */
  protected onListKey(event: KeyboardEvent, mode: 'typeahead' | 'multiselect'): void {
    if (event.ctrlKey || event.metaKey) return;
    const list = mode === 'typeahead' ? this.options() : this.multiAvailable();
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
        event.preventDefault();
        if (!open) {
          this.focused.set(true);
          return;
        }
        const chosen = list[this.highlightIndex()];
        if (chosen) {
          if (mode === 'typeahead') this.pick(chosen);
          else this.addMulti(chosen);
        }
        return;
      }
      case 'Tab': {
        const chosen = list[this.highlightIndex()];
        if (open && this.search().trim() && chosen) {
          if (mode === 'typeahead') this.pick(chosen, false);
          else this.addMulti(chosen, false);
        }
        return; // focus moves on as normal
      }
      case 'Escape':
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          this.focused.set(false);
        }
        return;
      case 'Backspace':
        if (mode === 'multiselect' && !this.search() && this.multiChosen().length) {
          event.preventDefault();
          const chosen = this.multiChosen();
          this.removeMulti(chosen[chosen.length - 1]);
        }
        return;
    }
  }

  protected setFromOption(o: LovOption): void {
    this.store.setValue(this.field().key, o.value, o);
  }

  /** Arrow-key roving selection for the pill/radio group — Right/Down move
   *  to the next option, Left/Up to the previous, wrapping at the ends.
   *  Focus follows the selection so Tab continues naturally from there. */
  protected onRadioKey(event: KeyboardEvent): void {
    const opts = this.options();
    if (!opts.length) return;
    const dir =
      event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 :
      event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!dir) return;
    event.preventDefault();
    const cur = opts.findIndex((o) => o.value === this.value());
    const nextIndex = (cur < 0 ? 0 : (cur + dir + opts.length) % opts.length);
    const next = opts[nextIndex];
    this.setFromOption(next);
    const group = event.currentTarget as HTMLElement;
    setTimeout(() => (group.querySelectorAll('button')[nextIndex] as HTMLElement | undefined)?.focus(), 0);
  }

  protected pick(o: LovOption, refocusAfter = true): void {
    this.store.setValue(this.field().key, o.label, o);
    this.clearSearch();
    this.focused.set(false);
    if (refocusAfter) this.refocus();
  }

  protected closeSoon(): void {
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => this.focused.set(false), 150);
  }

  protected addMulti(o: LovOption, refocusAfter = true): void {
    this.store.setValue(this.field().key, [...this.multiChosen(), o]);
    this.clearSearch();
    this.focused.set(false);
    if (refocusAfter) this.refocus();
  }

  /**
   * Picking an option (or clearing a value) removes the button/element that
   * currently has focus from the DOM — mousedown moves focus to the button
   * by default, then Angular's re-render deletes it, which drops focus
   * entirely (document.activeElement resets to <body>). With nothing
   * focused, the NEXT Tab press restarts tab order from the top of the
   * document instead of continuing from this field — reported as "Tab
   * jumps to the logo/menu". Explicitly refocusing the first focusable
   * element still inside this component after the DOM settles keeps focus
   * (and so Tab order) right here, whichever control re-rendered into.
   */
  private refocus(): void {
    setTimeout(() => {
      // Prefer the search/trigger input if one is still rendered (e.g.
      // multiselect keeps its input after adding a chip, so focus should
      // stay there to add the next one) — only fall back to whatever else
      // is focusable (a chosen-chip's remove button, typeahead's Clear)
      // when no input is present in this field's current state.
      const el = this.hostEl.querySelector<HTMLElement>('input') ?? this.hostEl.querySelector<HTMLElement>('button, [tabindex]');
      el?.focus();
    }, 0);
  }

  private clearSearch(): void {
    clearTimeout(this.searchTimer);
    this.search.set('');
    this.querySearch.set('');
    this.highlightIndex.set(0);
  }

  protected removeMulti(o: LovOption): void {
    this.refocus();
    const key = o.code ?? o.value;
    this.store.setValue(
      this.field().key,
      this.multiChosen().filter((c) => (c.code ?? c.value) !== key),
    );
  }
}
