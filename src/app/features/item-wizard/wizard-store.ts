import { Injectable, computed, signal } from '@angular/core';
import { isValidHsCode } from '../../core/format/hs-code';
import { ComponentRow, CompositionRow, ContentComponentRow, DeriveResult, FieldDef, FormSnapshot, LovOption, YarnTypeConfig, APPAREL_ATTRIBUTE_UGG_KEYS } from './wizard.types';

/** The API's yarnSource enum is title case ("Import"), while LOV values and
 *  copied metadata can arrive in any casing — compare accordingly, or the
 *  "HS code is mandatory for imports" rule silently never applies. */
export function isImportSource(v: unknown): boolean {
  return typeof v === 'string' && v.trim().toUpperCase() === 'IMPORT';
}

@Injectable()
export class WizardStore {
  private readonly config = signal<YarnTypeConfig | null>(null);
  readonly values = signal<FormSnapshot>({});
  readonly components = signal<ComponentRow[]>([]);

  readonly currentConfig = this.config.asReadonly();

  /**
   * True while the wizard is editing an existing DRAFT/REJECTED item. The
   * "start from" yarn is only a way to begin a new item -- it isn't stored
   * on the record -- so an edit has nothing to answer it with, and the
   * source step must not block the form.
   */
  readonly editMode = signal(false);

  setConfig(c: YarnTypeConfig): void {
    this.config.set(c);
    this.values.set({});
    this.components.set([]);
    this._liveDescription.set('');
  }

  /** Clears everything — config, values, components — for starting a
   *  brand-new item after a successful submit. */
  reset(): void {
    this.config.set(null);
    this.values.set({});
    this.components.set([]);
    this._liveDescription.set('');
    this.editMode.set(false);
  }

  load(values: FormSnapshot): void {
    this.values.set({ ...values });
  }

  value(key: string): unknown {
    return this.values()[key];
  }

  setValue(key: string, val: unknown, lovOption?: LovOption): void {
    const cfg = this.config();
    this.values.update((v) => {
      const next: FormSnapshot = { ...v, [key]: val };

      // If a LOV option with a code is provided, store the OID in the
      // companion <key>Code field so dependent LOVs can use it as a param.
      // This is used by color → colorCode → shade (oidColor).
      if (lovOption?.code != null) {
        next[`${key}Code`] = lovOption.code;
      } else if (val == null || val === '') {
        // Clear companion code field when value is cleared
        delete next[`${key}Code`];
      }

      // Any pick of Recipe type (even the same value again) means the user
      // is choosing a recipe: the "loaded with the item" marker goes, and
      // Generate Recipe No becomes available (see RecipeCodeField).
      if (key === 'recipeType') delete next['recipeFromItem'];

      // Clear fields that depend on this key
      if (cfg) {
        for (const f of cfg.fields) {
          // Match dependsOn entries against both the base key ('group') and
          // its Code companion ('groupCode') — configs may declare either,
          // and a field should clear whichever form was set.
          if (f.lov?.dependsOn?.some((d) => d === key || d === `${key}Code`)) delete next[f.key];
        }
      }

      return next;
    });
  }

  private readonly derived = computed<Record<string, DeriveResult>>(() => {
    const cfg = this.config();
    if (!cfg) return {};
    const v = this.values();
    const out: Record<string, DeriveResult> = {};
    for (const f of cfg.fields) {
      const r = f.derive?.(v);
      if (r) out[f.key] = r;
    }
    return out;
  });

  isLocked(key: string): boolean {
    return !!this.derived()[key]?.lock;
  }

  lockedValue(key: string): unknown {
    return this.derived()[key]?.value;
  }

  readonly effective = computed<FormSnapshot>(() => {
    const v: FormSnapshot = { ...this.values() };
    for (const [k, d] of Object.entries(this.derived())) {
      if (d.lock) v[k] = d.value;
    }
    return v;
  });

  readonly description = computed(() => {
    const cfg = this.config();
    return cfg ? cfg.describe(this.effective()) : '';
  });

  /**
   * The description the backend generated for the current selections, kept
   * here so anything that needs the real item description can reach it
   * without being handed it through the component tree.
   *
   * `description` above is the local placeholder shown before the preview
   * endpoint answers -- for a Twisted yarn it is as thin as "TWD 5-6 MM".
   * The HS rule engine reads itemDescription as one of its variables, so
   * which of the two it gets is the difference between a rule seeing a real
   * description and seeing three tokens.
   */
  private readonly _liveDescription = signal('');
  readonly liveDescription = this._liveDescription.asReadonly();

  setLiveDescription(v: string): void {
    this._liveDescription.set(v);
  }

  /** The backend's description when there is one, the local placeholder
   *  until then. */
  readonly bestDescription = computed(() => this._liveDescription() || this.description());

  lovParams(field: FieldDef): Record<string, string> | undefined {
    if (!field.lov) return undefined;
    const eff = this.effective();
    const params: Record<string, string> = {};

    for (const dep of field.lov.dependsOn ?? []) {
      const val = eff[dep];
      if (val == null || val === '') return undefined;

      // colorCode is the OID companion for color — pass it as oidColor for shade
      if (dep === 'colorCode') {
        params['colorCode'] = String(val);
      } else {
        params[dep] = String(val);
      }
    }

    // process is scoped to the active yarn type (RAW_WHITE/DYED_YARN/
    // TWISTED/COVERED) — config.id doubles as the formType code since the
    // rename that aligned internal type ids with the real API codes.
    // Finish is scoped the same way process is: /core/yarn-finishes takes
    // formType and narrows the enum to the values that form allows. Without
    // it every form offered every finish, which is why Melange/MM could be
    // picked on Twisting and Covering at all.
    // Count / Count Type use the Oracle yarn mapping endpoints, which are
    // also scoped by formType (+ oidYarnGroup via dependsOn: ['groupCode']).
    if (
      field.lov.key === 'process' ||
      field.lov.key === 'finish' ||
      field.lov.key === 'count' ||
      field.lov.key === 'countType'
    ) {
      const formType = this.config()?.id;
      if (formType) params['formType'] = formType;
    }

    // Apparel UGG-keyed attribute fields (YCS/YCT/BLC/...) are scoped by
    // itemTypeCode (DSY/FIL/MLY/RSY/SPX) — config.id doubles as that code.
    // ADDINFO is not a UGG lookup — it has its own per-item-type endpoint —
    // but it is scoped by the same code.
    if (APPAREL_ATTRIBUTE_UGG_KEYS.has(field.lov.key) || field.lov.key === 'ADDINFO') {
      const itemTypeCode = this.config()?.id;
      if (itemTypeCode) params['itemTypeCode'] = itemTypeCode;
    }

    return params;
  }

  fieldsForStep(stepId: string): FieldDef[] {
    const eff = this.effective();
    return (this.config()?.fields ?? []).filter(
      (f) => f.step === stepId && (f.visibleWhen?.(eff) ?? true),
    );
  }

  readonly completeness = computed(() => {
    const cfg = this.config();
    if (!cfg) return 0;
    const eff = this.effective();
    const required = cfg.fields.filter((f) => this.counts(f, eff) && (f.visibleWhen?.(eff) ?? true));
    if (!required.length) return 0;
    const filled = required.filter((f) => this.fieldFilled(f, eff)).length;
    return Math.round((filled / required.length) * 100);
  });

  isStepValid(stepId: string): boolean {
    const cfg = this.config();
    const stepDef = cfg?.steps.find((s) => s.id === stepId);
    if (stepDef?.kind === 'components') return this.isComponentsValid();

    const eff = this.effective();
    return this.fieldsForStep(stepId).every((f) => {
      if (f.control === 'yarnSearch') return this.yarnSearchValid(f, eff);
      if (f.control === 'hscode') return this.hsValid(eff);
      if (f.required && !this.isFilled(eff[f.key])) return false;
      if (f.control === 'composition' && !this.compositionValid(eff[f.key])) return false;
      if (f.control === 'contentMaster' && !this.contentMasterValid(f, eff)) return false;
      return true;
    });
  }

  /**
   * Names what a step's own Continue gate (isStepValid) would refuse it
   * for, instead of just refusing — the same per-field rules, but
   * collecting labels rather than short-circuiting on the first failure.
   * Mirrors the CMS wizard's `missing()` hint for the same reason: a
   * disabled Continue button says something is wrong but not what, and the
   * field the user is missing is often not the one they were just looking
   * at.
   */
  missingFieldLabels(stepId: string): string[] {
    const cfg = this.config();
    const stepDef = cfg?.steps.find((s) => s.id === stepId);
    if (stepDef?.kind === 'components') {
      return this.isComponentsValid() ? [] : ['at least one component'];
    }

    const eff = this.effective();
    const missing: string[] = [];
    for (const f of this.fieldsForStep(stepId)) {
      if (f.control === 'yarnSearch') {
        if (!this.yarnSearchValid(f, eff)) {
          missing.push(f.startNewOption ? 'start new or pick an existing yarn' : f.label);
        }
        continue;
      }
      if (f.control === 'hscode') {
        if (!this.hsValid(eff)) missing.push(f.label);
        continue;
      }
      if (f.required && !this.isFilled(eff[f.key])) {
        missing.push(f.label);
        continue;
      }
      if (f.control === 'composition' && !this.compositionValid(eff[f.key])) {
        missing.push(f.label);
      } else if (f.control === 'contentMaster') {
        missing.push(...this.contentMasterProblems(f, eff));
      }
    }
    return missing;
  }

  /**
   * A yarn picker with a "Start new" option needs one of the two answers;
   * a required picker (DSY's source yarn) needs a yarn. Neither applies
   * while editing -- see editMode.
   */
  private yarnSearchValid(f: FieldDef, eff: FormSnapshot): boolean {
    if (this.editMode()) return true;
    const picked = this.isFilled(eff[f.key]);
    if (f.startNewOption) return picked || eff[`${f.key}Mode`] === 'new';
    return f.required ? picked : true;
  }

  private hsValid(eff: FormSnapshot): boolean {
    // A hand-typed code must be in the 0000.0000 form (see isValidHsCode).
    if (eff['hsManual'] === true && this.isFilled(eff['hsCode']) && !isValidHsCode(String(eff['hsCode']))) {
      return false;
    }
    const required = isImportSource(eff['source']) || this.isFilled(eff['hsCode']);
    // A Datatex catalog row (hsCodeOid) is complete as picked: its
    // description may be blank, and the backend reads it off the row.
    return required
      ? this.isFilled(eff['hsCode']) && (this.isFilled(eff['hsDescription']) || this.isFilled(eff['hsCodeOid']))
      : true;
  }

  private counts(f: FieldDef, eff: FormSnapshot): boolean {
    if (f.control === 'hscode') return isImportSource(eff['source']);
    return !!f.required;
  }

  private fieldFilled(f: FieldDef, eff: FormSnapshot): boolean {
    if (f.control === 'hscode') return this.isFilled(eff['hsCode']) && this.isFilled(eff['hsDescription']);
    return this.isFilled(eff[f.key]);
  }

  private isFilled(v: unknown): boolean {
    if (v == null || v === '') return false;
    if (Array.isArray(v)) return v.length > 0;
    return true;
  }

  private compositionValid(v: unknown): boolean {
    const rows = Array.isArray(v) ? (v as CompositionRow[]) : [];
    if (!rows.length) return true;
    // Every row needs a real ratio: the API's fiber DTO sets a minimum of
    // 0.01 per entry, so a freshly-added row still sitting at 0 would be
    // rejected on submit. Blocking it here surfaces the problem while the
    // user is still on the Content step.
    if (rows.some((r) => !(r.ratio > 0))) return false;
    const total = rows.reduce((s, r) => s + (r.ratio || 0), 0);
    return total > 0 && total <= 100;
  }

  /**
   * Structured Content rows (Certificate/Brand/Content/Prefix/Postfix/Ratio).
   * Same shape of rule as compositionValid, plus the per-row requirements:
   * ContentComponentSelectionDto marks fiberOid required and ratio's minimum
   * as 0.01, and the business requires a Certificate on every row too (the
   * table has always marked it required and said so in its error line, but
   * this rule didn't check it, so Continue let a row through without one).
   *
   * An existing content master is exempt: it is an already-approved
   * breakdown shown read-only, so a row of it failing these checks would
   * block the step with nothing the user could do about it. Picking one is
   * the whole requirement.
   */
  private contentMasterValid(f: FieldDef, eff: FormSnapshot): boolean {
    return this.contentMasterProblems(f, eff).length === 0;
  }

  /** What's wrong with the Content table, named for the "Still needed"
   *  hint — empty when the step can continue. */
  private contentMasterProblems(f: FieldDef, eff: FormSnapshot): string[] {
    if (eff[`${f.key}Mode`] === 'existing') {
      return this.isFilled(eff[`${f.key}MasterOid`]) || this.isFilled(eff[`${f.key}MasterCode`]) ? [] : [f.label];
    }

    const raw = eff[f.key];
    const rows = Array.isArray(raw) ? (raw as ContentComponentRow[]) : [];
    if (!rows.length) return [];
    const out: string[] = [];
    if (rows.some((r) => r.fiberOid == null)) out.push(`${f.label} value in every row`);
    if (rows.some((r) => r.certificateOid == null)) out.push(`Certificate in every ${f.label} row`);
    if (rows.some((r) => !(r.ratio > 0))) out.push(`${f.label} ratio above 0`);
    const total = rows.reduce((s, r) => s + (r.ratio || 0), 0);
    if (!(total > 0 && total <= 100)) out.push(`${f.label} ratios totalling 100% or less`);
    return out;
  }

  // --- Component table (Dyed / Twisting / Covering) ---

  /**
   * Row 0 absorbs whatever the other rows do not claim, so the table always
   * totals exactly 100. A single row is the whole item; adding a row takes
   * its share out of row 0, and removing one gives that share back.
   *
   * This is the same rule the Content composition field applies, and it is
   * what Covering's inner yarn was already doing on its own — generalised
   * here so every component table behaves the same way.
   *
   * Tables with no ratio column (Dyed's single locked row) are left alone:
   * a ratio they never show and never send is noise.
   */
  private balanced(rows: ComponentRow[]): ComponentRow[] {
    if (!this.config()?.componentTable?.columns.includes('ratio')) return rows;
    if (!rows.length) return rows;
    if (rows.length === 1) return [{ ...rows[0], ratio: 100 }];
    const rest = rows.slice(1).reduce((s, r) => s + (r.ratio || 0), 0);
    return [{ ...rows[0], ratio: Math.max(0, 100 - rest) }, ...rows.slice(1)];
  }

  setComponents(rows: ComponentRow[]): void {
    this.components.set(this.balanced(rows));
  }

  addComponent(row: ComponentRow): void {
    const cfg = this.config();
    const max = cfg?.componentTable?.maxRows ?? Infinity;
    this.components.update((rows) => {
      if (max === 1) return [row]; // Dyed: replace-on-add
      return this.balanced([...rows, row]);
    });
  }

  removeComponent(index: number): void {
    this.components.update((rows) => this.balanced(rows.filter((_, i) => i !== index)));
  }

  updateComponent(index: number, patch: Partial<ComponentRow>): void {
    this.components.update((rows) => {
      const next = rows.map((r, i) => (i === index ? { ...r, ...patch } : r));
      // Row 0 is the balancing row — its own input is disabled in the
      // table, so an edit here is always to one of the others.
      return index === 0 ? next : this.balanced(next);
    });
  }

  readonly componentsTotal = computed(() =>
    this.components().reduce((s, r) => s + (r.ratio || 0), 0),
  );

  isComponentsValid(): boolean {
    const cfg = this.config();
    const table = cfg?.componentTable;
    if (!table) return true;
    const rows = this.components();
    if (!rows.length) return false;

    // Covering: must have an inner yarn (locked row 0) plus at least one outer yarn
    if (table.innerYarnKey) {
      const hasInner = rows[0]?.locked === true;
      const hasOuter = rows.some((r) => !r.locked);
      if (!hasInner || !hasOuter) return false;
    }

    if (table.columns.includes('ratio')) {
      // Same 0.01 minimum as fibers — a component row left at 0 fails the
      // API's own validation, so it can't count toward a valid table.
      if (rows.some((r) => !((r.ratio ?? 0) > 0))) return false;
      const total = this.componentsTotal();
      // ratios must sum to exactly 100 for a valid yarn composition
      if (total !== 100) return false;
    }
    return true;
  }
}
