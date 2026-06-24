import { Injectable, computed, signal } from '@angular/core';
import { CompositionRow, DeriveResult, FieldDef, FormSnapshot, YarnTypeConfig } from './wizard.types';

@Injectable()
export class WizardStore {
  private readonly config = signal<YarnTypeConfig | null>(null);
  readonly values = signal<FormSnapshot>({});

  readonly currentConfig = this.config.asReadonly();

  setConfig(c: YarnTypeConfig): void {
    this.config.set(c);
    this.values.set({});
  }

  load(values: FormSnapshot): void {
    this.values.set({ ...values });
  }

  value(key: string): unknown {
    return this.values()[key];
  }

  setValue(key: string, val: unknown): void {
    const cfg = this.config();
    this.values.update((v) => {
      const next: FormSnapshot = { ...v, [key]: val };
      if (cfg) {
        for (const f of cfg.fields) {
          if (f.lov?.dependsOn?.includes(key)) delete next[f.key];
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
    const v = this.values();
    const params: Record<string, string> = {};
    for (const p of field.lov.dependsOn ?? []) {
      const val = v[p];
      if (val == null || val === '') return undefined;
      params[p] = String(val);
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
    const eff = this.effective();
    return this.fieldsForStep(stepId).every((f) => {
      if (f.control === 'hscode') return this.hsValid(eff);
      if (f.required && !this.isFilled(eff[f.key])) return false;
      if (f.control === 'composition' && !this.compositionValid(eff[f.key])) return false;
      return true;
    });
  }

  // hsCode + hsDescription are a pair: required for import, or whenever a code is set.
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
}