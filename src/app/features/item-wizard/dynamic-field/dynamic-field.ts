import { Component, computed, inject, input, signal } from '@angular/core';
import { Lov } from '../lov';
import { WizardStore } from '../wizard-store';
import { FieldDef, LovOption } from '../wizard.types';
import { CompositionField } from '../composition-field/composition-field';
@Component({
  selector: 'app-dynamic-field',
  imports: [CompositionField],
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
        <select class="df__control" [disabled]="locked()" (change)="set(asSelect($event).value)">
          <option value="" [selected]="!value()" disabled>{{ f.placeholder ?? 'Select…' }}</option>
          @for (o of options(); track o.value) {
            <option [value]="o.value" [selected]="o.value === value()">{{ o.label }}</option>
          }
        </select>
      }
      @case ('radio') {
        <div class="df__pills">
          @for (o of options(); track o.value) {
            <button type="button" class="df__pill" [class.df__pill--on]="o.value === value()" (click)="set(o.value)">{{ o.label }}</button>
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
        <div class="df__typeahead">
          @if (value()) {
            <div class="df__chosen">
              <span>{{ value() }}</span>
              <button type="button" (click)="set(null)" aria-label="Clear">&#10005;</button>
            </div>
          } @else {
            <input class="df__control" [value]="search()" [placeholder]="f.placeholder ?? 'Search…'" (input)="search.set(asInput($event).value)" />
            @if (search()) {
              <div class="df__menu">
                @for (o of options(); track o.value) {
                  <button type="button" class="df__option" (click)="pick(o)">{{ o.label }}</button>
                } @empty {
                  <div class="df__empty">No matches</div>
                }
              </div>
            }
          }
        </div>
      }
      @case ('multiselect') {
        <div class="df__multi">
          @for (o of options(); track o.value) {
            <button type="button" class="df__chip" [class.df__chip--on]="multi().includes(o.value)" (click)="toggleMulti(o.value)">{{ o.label }}</button>
          }
        </div>
      }
      @case ('composition') {
        <app-composition-field [field]="f" />
      }
    }
  `,
})
export class DynamicField {
  field = input.required<FieldDef>();
 
  private store = inject(WizardStore);
  private lov = inject(Lov);
 
  protected search = signal('');
 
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
 
  protected asSelect = (e: Event) => e.target as HTMLSelectElement;
  protected asInput = (e: Event) => e.target as HTMLInputElement;
 
  protected set(val: unknown): void {
    this.store.setValue(this.field().key, val);
  }
 
  protected pick(o: LovOption): void {
    this.set(o.label);
    this.search.set('');
  }
 
  protected toggleMulti(v: string): void {
    const cur = this.multi();
    this.set(cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
  }
}
