import { Component, computed, inject, input, signal, viewChild, ElementRef } from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin } from '@angular/cdk/overlay';
import { Lov } from '../lov';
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
            (input)="search.set(asInput($event).value)"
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
        <div class="df__multi">
          @for (o of options(); track o.value) {
            <button type="button" class="df__chip" [class.df__chip--on]="multi().includes(o.value)" (click)="toggleMulti(o)">{{ o.label }}</button>
          }
        </div>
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

  protected search = signal('');
  protected focused = signal(false);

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
  protected multi = computed<string[]>(() => (this.value() as string[]) ?? []);

  private optionsRes = this.lov.options(
    computed(() => this.field().lov?.key),
    computed(() => this.store.lovParams(this.field())),
    this.search,
  );
  protected options = computed<LovOption[]>(() => this.optionsRes.value() ?? []);

  protected asInput = (e: Event) => e.target as HTMLInputElement;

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
    this.search.set('');
    this.focused.set(false);
  }

  protected closeSoon(): void {
    setTimeout(() => this.focused.set(false), 150);
  }

  protected toggleMulti(o: LovOption): void {
    const cur = this.multi();
    this.set(cur.includes(o.value) ? cur.filter((x) => x !== o.value) : [...cur, o.value]);
  }
}