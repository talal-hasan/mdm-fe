import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { WizardStore } from '../wizard-store';
import { RecipeCode } from '../recipe-code';
import { FieldDef } from '../wizard.types';

@Component({
  selector: 'app-recipe-code-field',
  styleUrl: './recipe-code-field.scss',
  template: `
    <div class="rc">
      <div class="rc__row">
        <input class="rc__input" [value]="code()" placeholder="Not generated yet" disabled />
        <button
          type="button"
          class="rc__btn"
          [disabled]="!recipeTypeCode() || loading()"
          (click)="generate()"
        >
          {{ loading() ? 'Generating…' : 'Generate Recipe No' }}
        </button>
      </div>
      @if (!recipeTypeCode()) {
        <p class="rc__hint">Select a recipe type first.</p>
      }
    </div>
  `,
})
export class RecipeCodeField {
  field = input.required<FieldDef>();

  private store = inject(WizardStore);
  private recipeCodeSvc = inject(RecipeCode);

  protected loading = signal(false);

  // The companion OID stored automatically by WizardStore.setValue when the
  // recipeType select option is picked (option.code -> 'recipeTypeCode')
  protected recipeTypeCode = computed(() => this.store.value('recipeTypeCode') as string | null);
  protected code = computed(() => (this.store.value(this.field().key) as string) ?? '');

  // Tracks which recipeTypeCode the currently-shown code was generated for,
  // so switching recipe type clears the now-stale code rather than leaving
  // a mismatched value sitting in the field.
  private generatedFor: string | null = null;

  constructor() {
    effect(() => {
      const current = this.recipeTypeCode();
      if (this.generatedFor !== null && current !== this.generatedFor) {
        this.store.setValue(this.field().key, null);
        this.store.setValue(`${this.field().key}Meta`, null);
        this.generatedFor = null;
      }
    });
  }

  protected async generate(): Promise<void> {
    const oid = this.recipeTypeCode();
    if (!oid) return;
    this.loading.set(true);
    try {
      const result = await this.recipeCodeSvc.generate(oid);
      // Display value shown in the input
      this.store.setValue(this.field().key, result.recipeSeries);
      // Full response cached alongside — needed by the final submission API,
      // never rendered (no FieldDef references this key so it's invisible in
      // the UI and review summary, but still rides along in the payload).
      this.store.setValue(`${this.field().key}Meta`, {
        contentRecipeSeries: result.contentRecipeSeries,
        oidContentRecipeType: result.oidContentRecipeType,
        recipeSeriesTempOid: result.recipeSeriesTempOid,
      });
      this.generatedFor = oid;
    } finally {
      this.loading.set(false);
    }
  }
}