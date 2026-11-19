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
        @if (!fromItem()) {
          <button
            type="button"
            class="rc__btn"
            [disabled]="!recipeTypeCode() || loading()"
            (click)="generate()"
          >
            {{ loading() ? 'Generating…' : 'Generate Recipe No' }}
          </button>
        }
      </div>
      @if (fromItem()) {
        <p class="rc__hint">The item's existing recipe number. Select a recipe type to generate a new one.</p>
      } @else if (!recipeTypeCode()) {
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
  /** Editing, with the recipe type and number the item was saved with, and
   *  Recipe type not picked since — nothing to generate. */
  protected fromItem = computed(() => this.store.value('recipeFromItem') === true && !!this.code());

  // A recipe code belongs to the recipe type it was generated for, which is
  // recorded alongside it (<key>Meta.oidContentRecipeType). Once Recipe type
  // is changed or cleared, a code for a different type is stale and is
  // cleared with it. Read from the stored meta rather than remembered here,
  // so it also covers a code that was copied in (Dyed's source yarn) rather
  // than generated in this field — the copy brings its matching type along,
  // so it is kept.
  constructor() {
    effect(() => {
      const current = this.recipeTypeCode();
      const code = this.code();
      const meta = this.store.value(`${this.field().key}Meta`) as { oidContentRecipeType?: number | string | null } | null;
      const forType = meta?.oidContentRecipeType;
      if (!code || forType == null) return;
      if (current == null || String(current) !== String(forType)) {
        this.store.setValue(this.field().key, null);
        this.store.setValue(`${this.field().key}Meta`, null);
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
    } finally {
      this.loading.set(false);
    }
  }
}