import { Component, computed, effect, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin, Overlay } from '@angular/cdk/overlay';
import { Lov, paramsEqual } from '../lov';
import { WizardStore } from '../wizard-store';
import { CompositionRow, FieldDef, LovOption } from '../wizard.types';

const MAX_CONTENT_ITEMS = 5;

@Component({
  selector: 'app-composition-field',
  imports: [CdkConnectedOverlay, CdkOverlayOrigin],
  styleUrl: './composition-field.scss',
  template: `
    <p class="cf__hint">One entry fills 100% automatically. Add more to split the ratio — the first entry auto-balances to the remainder. Max {{ maxItems }} items.</p>

    @for (r of rows(); track r.value; let first = $first) {
      <div class="cf__row">
        <span class="cf__name">{{ r.label }}</span>
        <span class="cf__ratio">
          <input type="number" min="0" max="100" [value]="r.ratio" [disabled]="first" (input)="setRatio(r.value, +asInput($event).value)" />
          <span>%</span>
        </span>
        <button type="button" class="cf__remove" (click)="remove(r.value)" aria-label="Remove">&#10005;</button>
      </div>
    }

    @if (atLimit()) {
      <p class="cf__limitMsg">Maximum {{ maxItems }} items reached. Remove one to add another.</p>
    } @else {
      <div class="cf__add">
        <input
          #trigger
          cdkOverlayOrigin
          #origin="cdkOverlayOrigin"
          class="cf__search"
          [value]="search()"
          [placeholder]="'Add ' + field().label.toLowerCase() + '…'"
          (focus)="onFocus()"
          (blur)="closeSoon()"
          (input)="onSearchInput(asInput($event).value)"
          (keydown)="onKey($event)"
        />
        <button type="button" class="cf__refresh" title="Refresh this list" aria-label="Refresh this list" (click)="options.reload()">&#8635;</button>

        <ng-template
          cdkConnectedOverlay
          [cdkConnectedOverlayOrigin]="origin"
          [cdkConnectedOverlayOpen]="focused()"
          [cdkConnectedOverlayWidth]="triggerWidth()"
          [cdkConnectedOverlayPositions]="overlayPositions"
          [cdkConnectedOverlayViewportMargin]="8" [cdkConnectedOverlayScrollStrategy]="scrollStrategy" (detach)="focused.set(false)"
        >
          <div class="cf__menu" #menu>
            @for (o of available(); track o.code ?? o.value; let i = $index) {
              <button type="button" tabindex="-1" class="cf__option" [class.cf__option--hl]="i === highlightIndex()" (mouseenter)="highlightIndex.set(i)" (mousedown)="$event.preventDefault(); add(o)">{{ o.label }}</button>
            } @empty {
              <div class="cf__empty">No matches</div>
            }
          </div>
        </ng-template>
      </div>
    }

    @if (rows().length) {
      <div class="cf__total" [class.cf__total--over]="over()">
        <span>Total</span>
        <span class="cf__badge">{{ total() }}% / 100%</span>
      </div>
      <div class="cf__bar"><div class="cf__fill" [style.width.%]="Math.min(total(), 100)"></div></div>
      @if (over()) { <p class="cf__err">Combined ratio can't exceed 100%.</p> }
    }
  `,
})
export class CompositionField {
  field = input.required<FieldDef>();

  private store = inject(WizardStore);
  private lov = inject(Lov);

  protected readonly Math = Math;
  protected readonly maxItems = MAX_CONTENT_ITEMS;
  protected search = signal(''); // bound to the input's value — updates on every keystroke
  protected querySearch = signal(''); // debounced — this is what triggers the LOV fetch
  protected focused = signal(false);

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
  protected highlightIndex = signal(0);

  constructor() {
    // New list (typed search, pick, reload) -> highlight starts at the top.
    effect(() => {
      this.available();
      this.highlightIndex.set(0);
    });
    // Keep the highlighted option in view as the arrows move past the edge.
    effect(() => {
      const idx = this.highlightIndex();
      setTimeout(() => document.querySelectorAll<HTMLElement>('.cf__menu .cf__option')[idx]?.scrollIntoView({ block: 'nearest' }), 0);
    });
  }

  /**
   *  ↓ / ↑        open the list, then move the highlight (wraps)
   *  Home / End   first / last option
   *  Enter        add the highlighted option
   *  Esc          close the list, keep focus here
   */
  protected onKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey) return; // Ctrl+Enter is the wizard's Continue
    const list = this.available();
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
          this.add(chosen);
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

  protected readonly overlayPositions = [
    { originX: 'start' as const, originY: 'bottom' as const, overlayX: 'start' as const, overlayY: 'top' as const, offsetY: 4 },
    { originX: 'start' as const, originY: 'top' as const, overlayX: 'start' as const, overlayY: 'bottom' as const, offsetY: -4 },
  ];

  protected triggerWidth = computed(() => {
    const el = this.trigger()?.nativeElement;
    return el ? el.getBoundingClientRect().width : 300;
  });

  // Reloadable from the template's ⟳ button, for values approved in Master
  // Data after this step was opened -- same as DynamicField's refresh.
  protected options = this.lov.options(
    computed(() => this.field().lov?.key),
    computed(() => this.store.lovParams(this.field()), { equal: paramsEqual }),
    this.querySearch,
  );

  // 300ms after typing stops before the LOV actually re-fetches. `search`
  // itself updates immediately so the input never looks laggy.
  protected onSearchInput(value: string): void {
    this.search.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.querySearch.set(value), 300);
  }

  protected rows = computed<CompositionRow[]>(() => (this.store.value(this.field().key) as CompositionRow[]) ?? []);
  protected total = computed(() => this.rows().reduce((s, r) => s + (r.ratio || 0), 0));
  protected over = computed(() => this.total() > 100);
  protected atLimit = computed(() => this.rows().length >= MAX_CONTENT_ITEMS);

  protected available = computed<LovOption[]>(() => {
    const chosen = new Set(this.rows().map((r) => r.value));
    return (this.options.value() ?? []).filter((o) => !chosen.has(o.value));
  });

  protected asInput = (e: Event) => e.target as HTMLInputElement;

  protected closeSoon(): void {
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => this.focused.set(false), 150);
  }

  /** Cancels a close still pending from a blur a moment ago. */
  protected onFocus(): void {
    clearTimeout(this.closeTimer);
    this.focused.set(true);
  }

  protected add(o: LovOption): void {
    if (this.atLimit()) return; // guard: max items enforced even if a stray click slips through
    this.commit([...this.rows(), { value: o.value, label: o.label, ratio: 0, code: o.code }]);
    clearTimeout(this.searchTimer);
    this.search.set('');
    this.querySearch.set('');
  }

  protected remove(value: string): void {
    this.commit(this.rows().filter((r) => r.value !== value));
  }

  protected setRatio(value: string, ratio: number): void {
    this.commit(this.rows().map((r) => (r.value === value ? { ...r, ratio } : r)));
  }

  private commit(rows: CompositionRow[]): void {
    if (rows.length <= 1) {
      this.store.setValue(this.field().key, rows.length === 1 ? [{ ...rows[0], ratio: 100 }] : rows);
      return;
    }
    // First row is the auto-balancing entry — its input is disabled in the
    // template, so it can never be the one setRatio() was called for.
    const [firstRow, ...rest] = rows;
    const restTotal = rest.reduce((s, r) => s + (r.ratio || 0), 0);
    const balanced = Math.min(100, Math.max(0, 100 - restTotal));
    this.store.setValue(this.field().key, [{ ...firstRow, ratio: balanced }, ...rest]);
  }
}
