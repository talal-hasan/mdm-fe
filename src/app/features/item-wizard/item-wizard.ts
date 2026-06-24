import { Component, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ECRU_CONFIG, getConfig, SEGMENTS, SegmentOption, TYPE_REGISTRY } from './Ecru.config';
import { WizardStore } from './wizard-store';
import { DynamicField } from './dynamic-field/dynamic-field';
import { RequestStore } from '../../core/state/request-store';
import { CompositionRow } from './wizard.types';

interface UiStep {
  id: string;
  title: string;
  kind: 'segment' | 'type' | 'fields' | 'review';
}

interface SummaryRow {
  label: string;
  value: string;
}

@Component({
  selector: 'app-item-wizard',
  imports: [DynamicField],
  providers: [WizardStore],
  templateUrl: './item-wizard.html',
  styleUrl: './item-wizard.scss',
})
export class ItemWizard {
  protected store = inject(WizardStore);
  private requests = inject(RequestStore);
  private router = inject(Router);

  protected readonly segments = SEGMENTS;
  protected readonly types = TYPE_REGISTRY;

  protected segment = signal<SegmentOption | null>(null);
  protected selectedType = signal<string | null>(null);
  protected stepIndex = signal(0);
  protected maxReached = signal(0);

  protected typeLabel = computed(() => this.types.find((t) => t.id === this.selectedType())?.label ?? '');

  protected steps = computed<UiStep[]>(() => {
    const meta: UiStep[] = [
      { id: 'segment', title: 'Segment', kind: 'segment' },
      { id: 'type', title: 'Type', kind: 'type' },
    ];
    const cfg = this.store.currentConfig() ?? ECRU_CONFIG;
    const fieldSteps: UiStep[] = cfg.steps.map((s) => ({ id: s.id, title: s.title, kind: 'fields' }));
    return [...meta, ...fieldSteps, { id: 'review', title: 'Review', kind: 'review' }];
  });

  protected currentStep = computed(() => this.steps()[this.stepIndex()]);
  protected fields = computed(() => this.store.fieldsForStep(this.currentStep().id));
  protected isLast = computed(() => this.stepIndex() === this.steps().length - 1);
  protected isCardStep = computed(() => ['segment', 'type'].includes(this.currentStep().kind));

  protected allValid = computed(() =>
    (this.store.currentConfig()?.steps ?? []).every((s) => this.store.isStepValid(s.id)),
  );

  protected canContinue = computed(() => {
    const s = this.currentStep();
    if (s.kind === 'segment') return !!this.segment();
    if (s.kind === 'type') return !!this.selectedType();
    if (s.kind === 'review') return this.allValid();
    return this.store.isStepValid(s.id);
  });

  protected summary = computed<SummaryRow[]>(() => {
    const eff = this.store.effective();
    const rows: SummaryRow[] = [
      { label: 'Segment', value: this.segment()?.label ?? '' },
      { label: 'Organization', value: this.segment()?.organization ?? '' },
      { label: 'Type', value: this.typeLabel() },
    ];
    for (const f of this.store.currentConfig()?.fields ?? []) {
      const v = eff[f.key];
      if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
      rows.push({ label: f.label, value: this.format(v) });
    }
    return rows;
  });

  constructor() {
    effect(() => this.maxReached.update((m) => Math.max(m, this.stepIndex())));
  }

  protected chooseSegment(s: SegmentOption): void {
    this.segment.set(s);
    this.next();
  }

  protected chooseType(id: string): void {
    this.selectedType.set(id);
    this.store.setConfig(getConfig(id));
    this.next();
  }

  protected next(): void {
    if (this.canContinue() && !this.isLast()) this.stepIndex.update((i) => i + 1);
  }

  protected back(): void {
    if (this.stepIndex() > 0) this.stepIndex.update((i) => i - 1);
    else this.router.navigate(['/inventory']);
  }

  protected goTo(i: number): void {
    if (i <= this.maxReached()) this.stepIndex.set(i);
  }

  protected submit(): void {
    if (!this.allValid()) return;
    const eff = this.store.effective();
    this.requests.add({
      description: this.store.description(),
      type: this.typeLabel(),
      segment: this.segment()?.label ?? '',
      organization: this.segment()?.organization ?? '',
      payload: {
        segment: this.segment()?.id,
        organization: this.segment()?.organization,
        type: this.selectedType(),
        ...eff,
      },
    });
    this.router.navigate(['/requested']);
  }

  private format(v: unknown): string {
    if (Array.isArray(v)) {
      return (v as CompositionRow[]).map((r) => `${r.ratio}% ${r.label}`).join(', ');
    }
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return String(v);
  }
}