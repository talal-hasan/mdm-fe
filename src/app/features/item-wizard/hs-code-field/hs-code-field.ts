import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { WizardStore } from '../wizard-store';
import { HsCode } from '../hs-code';
import { FieldDef } from '../wizard.types';

type Phase = 'idle' | 'applied' | 'browse' | 'manual';

@Component({
  selector: 'app-hs-code-field',
  styleUrl: './hs-code-field.scss',
  template: `
    <div class="hs">
      <p class="hs__hint">
        @if (isImport()) { HS code and description are required for import. }
        @else { HS code is optional — but if you set one, a description is required. }
      </p>

      <!-- code row -->
      <div class="hs__coderow">
        @if (phase() === 'manual') {
          <input class="hs__input" [value]="codeStr()" placeholder="Enter HS code" (input)="setCode(asInput($event).value)" />
        } @else if (phase() === 'browse') {
          <select class="hs__input" (change)="selectCode(asSelect($event).value)">
            <option value="" disabled [selected]="!code()">Select HS code…</option>
            @for (c of codes(); track c) { <option [value]="c" [selected]="c === code()">{{ c }}</option> }
          </select>
        } @else {
          <div class="hs__code">{{ code() || '—' }}</div>
        }
        @if (!browseOnly()) {
          <button type="button" class="hs__btn hs__btn--primary" [disabled]="loading()" (click)="apply()">
            {{ loading() ? 'Applying…' : 'Apply HS Code' }}
          </button>
        }
      </div>

      <!-- description control -->
      @if (showDesc()) {
        <label class="hs__label">HS description</label>
        @if (descMode() === 'single') {
          <div class="hs__readonly">{{ descStr() }}</div>
        } @else if (descMode() === 'multi') {
          <select class="hs__input" (change)="setDesc(asSelect($event).value)">
            <option value="" disabled [selected]="!desc()">Select description…</option>
            @for (d of descriptions(); track d) { <option [value]="d" [selected]="d === desc()">{{ d }}</option> }
          </select>
        } @else {
          <input class="hs__input" [value]="descStr()" placeholder="Enter HS description" (input)="setDesc(asInput($event).value)" />
        }
      }

      @if (noMatchReason()) {
        <p class="hs__noMatch">{{ noMatchReason() }} — browse the list or enter the code manually below.</p>
      }

      <div class="hs__links">
        @if (!browseOnly()) {
          @if (phase() !== 'browse') { <button type="button" class="hs__link" (click)="browse()">Browse all codes</button> }
          @if (phase() !== 'manual') { <button type="button" class="hs__link" (click)="manual()">Enter manually</button> }
        }
        @if (phase() !== 'idle') { <button type="button" class="hs__link" (click)="reset()">Reset</button> }
      </div>
    </div>
  `,
})
export class HsCodeField {
  field = input.required<FieldDef>();

  private store = inject(WizardStore);
  private hs = inject(HsCode);

  protected phase = signal<Phase>('idle');
  protected loading = signal(false);
  protected codes = signal<string[]>([]);
  protected descriptions = signal<string[]>([]);
  protected descMode = signal<'single' | 'multi' | 'manual'>('multi');
  protected noMatchReason = signal<string | null>(null);

  protected code = computed(() => this.store.value('hsCode'));
  protected desc = computed(() => this.store.value('hsDescription'));
  protected codeStr = computed(() => (this.code() ?? '') + '');
  protected descStr = computed(() => (this.desc() ?? '') + '');
  protected isImport = computed(() => this.store.value('source') === 'IMPORT');
  protected showDesc = computed(() => this.phase() === 'manual' || !!this.code());
  protected browseOnly = computed(() => !!this.field().browseOnly);

  constructor() {
    // No match endpoint to auto-apply against (Apparel) — skip straight to
    // the browse list instead of showing an Apply button with nothing to do.
    effect(() => {
      if (this.browseOnly() && this.phase() === 'idle') {
        void this.browse();
      }
    });
  }

  protected asInput = (e: Event) => e.target as HTMLInputElement;
  protected asSelect = (e: Event) => e.target as HTMLSelectElement;

  protected async apply(): Promise<void> {
    this.loading.set(true);
    this.noMatchReason.set(null);
    try {
      const res = await this.hs.suggest(this.store.effective(), this.store.description());
      if (res.hsCode) {
        this.store.setValue('hsCode', res.hsCode);
        this.applyDescriptions(res.descriptions);
        this.phase.set('applied');
      } else {
        this.noMatchReason.set(res.reason ?? 'No matching HS code was found');
        await this.loadList();
        this.phase.set('browse');
      }
    } catch {
      // Match endpoint failed (network/validation) — fall back to letting
      // the user browse the full code list rather than leaving the button
      // stuck on "Applying…" with no way forward.
      this.noMatchReason.set('HS code lookup failed');
      await this.loadList();
      this.phase.set('browse');
    } finally {
      this.loading.set(false);
    }
  }

  protected async selectCode(c: string): Promise<void> {
    this.store.setValue('hsCode', c);
    this.store.setValue('hsDescription', null);
    const res = await this.hs.descriptions(c);
    this.applyDescriptions(res.descriptions);
  }

  protected setCode(v: string): void {
    this.store.setValue('hsCode', v || null);
  }

  protected setDesc(v: string): void {
    this.store.setValue('hsDescription', v || null);
  }

  protected async browse(): Promise<void> {
    await this.loadList();
    this.store.setValue('hsDescription', null);
    this.noMatchReason.set(null);
    this.phase.set('browse');
  }

  protected manual(): void {
    this.descMode.set('manual');
    this.noMatchReason.set(null);
    this.phase.set('manual');
  }

  protected async reset(): Promise<void> {
    this.store.setValue('hsCode', null);
    this.store.setValue('hsDescription', null);
    this.descriptions.set([]);
    this.noMatchReason.set(null);
    if (this.browseOnly()) {
      await this.loadList();
      this.phase.set('browse');
    } else {
      this.phase.set('idle');
    }
  }

  private async loadList(): Promise<void> {
    const res = await this.hs.list();
    this.codes.set(res.codes);
  }

  private applyDescriptions(list: string[]): void {
    this.descriptions.set(list);
    if (list.length === 1) {
      this.descMode.set('single');
      this.store.setValue('hsDescription', list[0]);
    } else if (list.length > 1) {
      this.descMode.set('multi');
      this.store.setValue('hsDescription', null);
    } else {
      this.descMode.set('manual');
      this.store.setValue('hsDescription', null);
    }
  }
}
