import { Component, computed, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin } from '@angular/cdk/overlay';
import { Lov, paramsEqual } from '../lov';
import { WizardStore } from '../wizard-store';
import { CompositionRow, FieldDef, LovOption } from '../wizard.types';

const MAX_CONTENT_ITEMS = 5;

@Component({
  selector: 'app-composition-field',
  imports: [CdkConnectedOverlay, CdkOverlayOrigin],
  styleUrl: './composition-field.scss',
  template: `
    <p class="cf__hint">One entry fills 100% automatically. Add more to split the ratio. Max {{ maxItems }} items.</p>

    @for (r of rows(); track r.value) {
      <div class="cf__row">
        <span class="cf__name">{{ r.label }}</span>
        <span class="cf__ratio">
          <input type="number" min="0" max="100" [value]="r.ratio" [disabled]="single()" (input)="setRatio(r.value, +asInput($event).value)" />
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
          (focus)="focused.set(true)"
          (blur)="closeSoon()"
          (input)="onSearchInput(asInput($event).value)"
        />

        <ng-template
          cdkConnectedOverlay
          [cdkConnectedOverlayOrigin]="origin"
          [cdkConnectedOverlayOpen]="focused()"
          [cdkConnectedOverlayWidth]="triggerWidth()"
          [cdkConnectedOverlayPositions]="overlayPositions"
          [cdkConnectedOverlayViewportMargin]="8"
        >
          <div class="cf__menu">
            @for (o of available(); track o.value) {
              <button type="button" class="cf__option" (mousedown)="add(o)">{{ o.label }}</button>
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

  private trigger = viewChild<ElementRef<HTMLInputElement>>('trigger');

  protected readonly overlayPositions = [
    { originX: 'start' as const, originY: 'bottom' as const, overlayX: 'start' as const, overlayY: 'top' as const, offsetY: 4 },
    { originX: 'start' as const, originY: 'top' as const, overlayX: 'start' as const, overlayY: 'bottom' as const, offsetY: -4 },
  ];

  protected triggerWidth = computed(() => {
    const el = this.trigger()?.nativeElement;
    return el ? el.getBoundingClientRect().width : 300;
  });

  private options = this.lov.options(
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
  protected single = computed(() => this.rows().length === 1);
  protected total = computed(() => this.rows().reduce((s, r) => s + (r.ratio || 0), 0));
  protected over = computed(() => this.total() > 100);
  protected atLimit = computed(() => this.rows().length >= MAX_CONTENT_ITEMS);

  protected available = computed<LovOption[]>(() => {
    const chosen = new Set(this.rows().map((r) => r.value));
    return (this.options.value() ?? []).filter((o) => !chosen.has(o.value));
  });

  protected asInput = (e: Event) => e.target as HTMLInputElement;

  protected closeSoon(): void {
    setTimeout(() => this.focused.set(false), 150);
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
    const normalized = rows.length === 1 ? [{ ...rows[0], ratio: 100 }] : rows;
    this.store.setValue(this.field().key, normalized);
  }
}
