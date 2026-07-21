import { Injectable, computed, signal } from '@angular/core';
import { ComponentRow, CompositionRow, DeriveResult, FieldDef, FormSnapshot, LovOption, YarnTypeConfig, APPAREL_ATTRIBUTE_UGG_KEYS } from './wizard.types';

@Injectable()
export class WizardStore {
  private readonly config = signal<YarnTypeConfig | null>(null);
  readonly values = signal<FormSnapshot>({});
  readonly components = signal<ComponentRow[]>([]);

  readonly currentConfig = this.config.asReadonly();

  setConfig(c: YarnTypeConfig): void {
    this.config.set(c);
    this.values.set({});
    this.components.set([]);
  }

  /** Clears everything — config, values, components — for starting a
   *  brand-new item after a successful submit. */
  reset(): void {
    this.config.set(null);
    this.values.set({});
    this.components.set([]);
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
    if (field.lov.key === 'process') {
      const formType = this.config()?.id;
      if (formType) params['formType'] = formType;
    }

    // Apparel UGG-keyed attribute fields (YCS/YCT/BLC/...) are scoped by
    // itemTypeCode (DSY/FIL/MLY/RSY/SPX) — config.id doubles as that code.
    if (APPAREL_ATTRIBUTE_UGG_KEYS.has(field.lov.key)) {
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
      if (f.control === 'hscode') return this.hsValid(eff);
      if (f.required && !this.isFilled(eff[f.key])) return false;
      if (f.control === 'composition' && !this.compositionValid(eff[f.key])) return false;
      return true;
    });
  }

  private hsValid(eff: FormSnapshot): boolean {
    const required = eff['source'] === 'IMPORT' || this.isFilled(eff['hsCode']);
    return required ? this.isFilled(eff['hsCode']) && this.isFilled(eff['hsDescription']) : true;
  }

  private counts(f: FieldDef, eff: FormSnapshot): boolean {
    if (f.control === 'hscode') return eff['source'] === 'IMPORT';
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
    const rows = (v as CompositionRow[]) ?? [];
    if (!rows.length) return true;
    const total = rows.reduce((s, r) => s + (r.ratio || 0), 0);
    return total > 0 && total <= 100;
  }

  // --- Component table (Dyed / Twisting / Covering) ---

  setComponents(rows: ComponentRow[]): void {
    this.components.set(rows);
  }

  addComponent(row: ComponentRow): void {
    const cfg = this.config();
    const max = cfg?.componentTable?.maxRows ?? Infinity;
    this.components.update((rows) => {
      if (max === 1) return [row]; // Dyed: replace-on-add
      return [...rows, row];
    });
  }

  removeComponent(index: number): void {
    this.components.update((rows) => rows.filter((_, i) => i !== index));
  }

  updateComponent(index: number, patch: Partial<ComponentRow>): void {
    this.components.update((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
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
      const total = this.componentsTotal();
      // ratios must sum to exactly 100 for a valid yarn composition
      if (total !== 100) return false;
    }
    return true;
  }
}
