import { Component, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ECRU_CONFIG, getConfig, SEGMENTS, SegmentOption, TYPE_REGISTRY } from './Ecru.config';
import { WizardStore } from './wizard-store';
import { DynamicField } from './dynamic-field/dynamic-field';
 
interface UiStep {
  id: string;
  title: string;
  kind: 'segment' | 'type' | 'fields';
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
  private router = inject(Router);
 
  protected readonly segments = SEGMENTS;
  protected readonly types = TYPE_REGISTRY;
 
  protected segment = signal<SegmentOption | null>(null);
  protected selectedType = signal<string | null>(null);
  protected stepIndex = signal(0);
  protected maxReached = signal(0);
 
  protected steps = computed<UiStep[]>(() => {
    const meta: UiStep[] = [
      { id: 'segment', title: 'Segment', kind: 'segment' },
      { id: 'type', title: 'Type', kind: 'type' },
    ];
    const cfg = this.store.currentConfig() ?? ECRU_CONFIG;
    const fieldSteps: UiStep[] = cfg.steps.map((s) => ({ id: s.id, title: s.title, kind: 'fields' }));
    return [...meta, ...fieldSteps];
  });
 
  protected currentStep = computed(() => this.steps()[this.stepIndex()]);
  protected fields = computed(() => this.store.fieldsForStep(this.currentStep().id));
  protected isLast = computed(() => this.stepIndex() === this.steps().length - 1);
 
  protected canContinue = computed(() => {
    const s = this.currentStep();
    if (s.kind === 'segment') return !!this.segment();
    if (s.kind === 'type') return !!this.selectedType();
    return this.store.isStepValid(s.id);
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
    // Hands off to BPMN: POST /api/items then poll status.
    const payload = {
      segment: this.segment()?.id,
      organization: this.segment()?.organization,
      type: this.selectedType(),
      ...this.store.effective(),
    };
    console.log('submit', payload);
  }
}
