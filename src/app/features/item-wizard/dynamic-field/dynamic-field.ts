import { Component, computed, effect, inject, input, signal, viewChild, ElementRef } from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin } from '@angular/cdk/overlay';
import { Lov, paramsEqual } from '../lov';
import { WizardStore } from '../wizard-store';
import { FieldDef, LovOption } from '../wizard.types';
import { CompositionField } from '../composition-field/composition-field';
import { HsCodeField } from '../hs-code-field/hs-code-field';
import { RecipeCodeField } from '../recipe-code-field/recipe-code-field';
import { YarnSearchField } from '../yarn-search-field/yarn-search-field';

@Component({
  selector: 'app-dynamic-field',
  imports: [CompositionField, HsCodeField, RecipeCodeField, YarnSearchField, CdkConnectedOverlay, CdkOverlayOrigin],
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
        <select class="df__control" [disabled]="locked()" (change)="setFromSelect($event)">
          <option value="" [selected]="!value()" disabled>{{ f.placeholder ?? 'Select…' }}</option>
          @for (o of options(); track o.value) {
            <option [value]="o.value" [selected]="o.value === value()">{{ o.label }}</option>
          }
        </select>
      }
      @case ('radio') {
        <div class="df__pills">
          @for (o of options(); track o.value) {
            <button type="button" class="df__pill" [class.df__pill--on]="o.value === value()" (click)="setFromOption(o)">{{ o.label }}</button>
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
        <input class="df__control" [value]="(value() ?? '') + ''" [placeholder]="f.placeholder ?? ''" (input)="set(asInput($event).value)" />
      }
      @case ('typeahead') {
        @if (value()) {
          <div class="df__chosen">
            <span>{{ value() }}</span>
            <button type="button" (click)="clearValue()" aria-label="Clear">&#10005;</button>
          </div>
        } @else {
          <input
            #trigger
            cdkOverlayOrigin
            #origin="cdkOverlayOrigin"
            class="df__control"
            [value]="search()"
            [placeholder]="f.placeholder ?? 'Search…'"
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
            <div class="df__menu">
              @for (o of options(); track o.value) {
                <button type="button" class="df__option" (mousedown)="pick(o)">{{ o.label }}</button>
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
            @for (o of multiChosen(); track o.value) {
              <span class="df__chip df__chip--on">
                {{ o.label }}
                <button type="button" (click)="removeMulti(o.value)" aria-label="Remove">&#10005;</button>
              </span>
            }
          </div>
        }
        <input
          #trigger
          cdkOverlayOrigin
          #origin="cdkOverlayOrigin"
          class="df__control"
          [value]="search()"
          [placeholder]="f.placeholder ?? 'Search…'"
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
          <div class="df__menu">
            @for (o of multiAvailable(); track o.value) {
              <button type="button" class="df__option" (mousedown)="addMulti(o)">{{ o.label }}</button>
            } @empty {
              <div class="df__empty">{{ search().length ? 'No matches' : 'Type to search…' }}</div>
            }
          </div>
        </ng-template>
      }
      @case ('composition') {
        <app-composition-field [field]="f" />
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
  `,
})
export class DynamicField {
  field = input.required<FieldDef>();

  private store = inject(WizardStore);
  private lov = inject(Lov);

  protected search = signal(''); // bound to the input's value — updates on every keystroke
  protected querySearch = signal(''); // debounced — this is what triggers the LOV fetch
  protected focused = signal(false);

  private searchTimer?: ReturnType<typeof setTimeout>;

  private trigger = viewChild<ElementRef<HTMLInputElement>>('trigger');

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
  protected value = computed(() => {
    const k = this.field().key;
    return this.locked() ? this.store.lockedValue(k) : this.store.value(k);
  });

  // multiselect stores the full LovOption (not just the value string) so
  // chosen chips keep their label even after the LOV is re-fetched with a
  // narrower search — with search-gated fields, a previously chosen item
  // may not appear in the current options() result at all.
  protected multiChosen = computed<LovOption[]>(() => (this.value() as LovOption[]) ?? []);
  protected multiAvailable = computed<LovOption[]>(() => {
    const chosen = new Set(this.multiChosen().map((o) => o.value));
    return this.options().filter((o) => !chosen.has(o.value));
  });

  private optionsRes = this.lov.options(
    computed(() => this.field().lov?.key),
    computed(() => this.store.lovParams(this.field()), { equal: paramsEqual }),
    this.querySearch,
  );
  protected options = computed<LovOption[]>(() => this.optionsRes.value() ?? []);

  private defaultApplied = false;

  constructor() {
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
      const match = this.options().find((o) => o.value === def);
      if (!match) return; // not loaded yet (or genuinely absent) — try again next tick
      this.defaultApplied = true;
      this.store.setValue(this.field().key, match.value, match);
    });
  }

  protected asInput = (e: Event) => e.target as HTMLInputElement;

  // 300ms after typing stops before the LOV actually re-fetches. `search`
  // itself updates immediately so the input never looks laggy.
  protected onSearchInput(value: string): void {
    this.search.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.querySearch.set(value), 300);
  }

  protected clearValue(): void {
    this.store.setValue(this.field().key, null);
  }

  protected set(val: unknown): void {
    this.store.setValue(this.field().key, val);
  }

  protected setFromSelect(event: Event): void {
    const val = (event.target as HTMLSelectElement).value;
    const option = this.options().find((o) => o.value === val);
    this.store.setValue(this.field().key, val, option);
  }

  protected setFromOption(o: LovOption): void {
    this.store.setValue(this.field().key, o.value, o);
  }

  protected pick(o: LovOption): void {
    this.store.setValue(this.field().key, o.label, o);
    this.clearSearch();
    this.focused.set(false);
  }

  protected closeSoon(): void {
    setTimeout(() => this.focused.set(false), 150);
  }

  protected addMulti(o: LovOption): void {
    this.store.setValue(this.field().key, [...this.multiChosen(), o]);
    this.clearSearch();
    this.focused.set(false);
  }

  private clearSearch(): void {
    clearTimeout(this.searchTimer);
    this.search.set('');
    this.querySearch.set('');
  }

  protected removeMulti(value: string): void {
    this.store.setValue(
      this.field().key,
      this.multiChosen().filter((o) => o.value !== value),
    );
  }
}
