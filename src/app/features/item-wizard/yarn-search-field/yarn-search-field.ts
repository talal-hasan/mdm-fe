import { Component, computed, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin } from '@angular/cdk/overlay';
import { Inventory } from '../../inventory/inventory';
import { YarnSearchResult } from '../../inventory/inventory.types';
import { WizardStore } from '../wizard-store';
import { FieldDef } from '../wizard.types';

@Component({
  selector: 'app-yarn-search-field',
  imports: [CdkConnectedOverlay, CdkOverlayOrigin],
  styleUrl: './yarn-search-field.scss',
  template: `
    @if (selected()) {
      <div class="ys__chosen">
        <span>{{ selected() }}</span>
        <button type="button" (click)="clear()" aria-label="Clear">&#10005;</button>
      </div>
    } @else {
      <input
        #trigger
        cdkOverlayOrigin
        #origin="cdkOverlayOrigin"
        class="ys__input"
        [value]="search()"
        [placeholder]="field().placeholder ?? 'Search by description…'"
        (focus)="focused.set(true)"
        (blur)="closeSoon()"
        (input)="onSearch($any($event.target).value)"
      />

      <ng-template
        cdkConnectedOverlay
        [cdkConnectedOverlayOrigin]="origin"
        [cdkConnectedOverlayOpen]="focused()"
        [cdkConnectedOverlayWidth]="triggerWidth()"
        [cdkConnectedOverlayPositions]="overlayPositions"
        [cdkConnectedOverlayViewportMargin]="8"
      >
        <div class="ys__menu">
          @if (loading()) {
            <div class="ys__empty">Searching…</div>
          } @else {
            @for (it of results(); track it.itemCode) {
              <button type="button" class="ys__option" (mousedown)="pick(it)">
                <span class="ys__code">{{ it.itemCode }}</span>
                <span class="ys__desc">{{ it.description }}</span>
              </button>
            } @empty {
              <div class="ys__empty">{{ search().length < 2 ? 'Type 2+ characters…' : 'No matches' }}</div>
            }
          }
        </div>
      </ng-template>
    }
  `,
})
export class YarnSearchField {
  field = input.required<FieldDef>();

  private store = inject(WizardStore);
  private inventory = inject(Inventory);

  protected search = signal('');
  protected focused = signal(false);
  protected loading = signal(false);
  protected results = signal<YarnSearchResult[]>([]);

  private trigger = viewChild<ElementRef<HTMLInputElement>>('trigger');

  protected readonly overlayPositions = [
    { originX: 'start' as const, originY: 'bottom' as const, overlayX: 'start' as const, overlayY: 'top' as const, offsetY: 4 },
    { originX: 'start' as const, originY: 'top' as const, overlayX: 'start' as const, overlayY: 'bottom' as const, offsetY: -4 },
  ];

  protected triggerWidth = computed(() => {
    const el = this.trigger()?.nativeElement;
    return el ? el.getBoundingClientRect().width : 300;
  });

  protected selected = computed(() => this.store.value(this.field().key) as string | null);

  private timer: ReturnType<typeof setTimeout> | undefined;

  protected onSearch(q: string): void {
    this.search.set(q);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.runSearch(q), 250);
  }

  private async runSearch(q: string): Promise<void> {
    if (q.trim().length < 2) { this.results.set([]); return; }
    this.loading.set(true);
    // Dyed-only: this field is only used for Dyed's sourceYarn lookup now
    // (Covering's inner-yarn moved to the shared ComponentDialog + generic search)
    const items = await this.inventory.searchDyedBaseItems(q);
    this.results.set(items);
    this.loading.set(false);
  }

  protected pick(item: YarnSearchResult): void {
    this.store.setValue(this.field().key, item.description);
    this.store.setValue(`${this.field().key}ItemCode`, item.itemCode);
    this.store.setValue(`${this.field().key}Oid`, item.oid);
    this.search.set('');
    this.focused.set(false);
  }

  protected clear(): void {
    this.store.setValue(this.field().key, null);
    this.store.setValue(`${this.field().key}ItemCode`, null);
  }

  protected closeSoon(): void {
    setTimeout(() => this.focused.set(false), 150);
  }
}