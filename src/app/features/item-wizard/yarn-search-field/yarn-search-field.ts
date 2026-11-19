import { Component, computed, effect, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin, Overlay } from '@angular/cdk/overlay';
import { Inventory } from '../../inventory/inventory';
import { YarnSearchResult } from '../../inventory/inventory.types';
import { WizardStore } from '../wizard-store';
import { FieldDef } from '../wizard.types';

@Component({
  selector: 'app-yarn-search-field',
  imports: [CdkConnectedOverlay, CdkOverlayOrigin],
  styleUrl: './yarn-search-field.scss',
  template: `
    @if (store.editMode()) {
      <p class="ys__note">Editing an existing item — the fields below are loaded from it, so there is nothing to start from.</p>
    } @else {
    @if (field().startNewOption) {
      <div class="ys__modes" role="group" aria-label="Start from">
        <button type="button" class="ys__mode" [class.is-on]="mode() === 'new'" (click)="setMode('new')">
          <span class="ys__modename">Start new</span>
          <span class="ys__modehint">Enter every field yourself</span>
        </button>
        <button type="button" class="ys__mode" [class.is-on]="mode() === 'existing'" (click)="setMode('existing')">
          <span class="ys__modename">{{ field().existingModeLabel ?? 'Copy an existing yarn' }}</span>
          <span class="ys__modehint">{{ field().existingModeHint ?? 'Fill the form from a yarn, then change what differs' }}</span>
        </button>
      </div>
    }
    @if (showPicker()) {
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
        (focus)="onFocus()"
        (blur)="closeSoon()"
        (input)="onSearch($any($event.target).value)"
        (keydown)="onKey($event)"
      />

      <ng-template
        cdkConnectedOverlay
        [cdkConnectedOverlayOrigin]="origin"
        [cdkConnectedOverlayOpen]="focused()"
        [cdkConnectedOverlayWidth]="triggerWidth()"
        [cdkConnectedOverlayPositions]="overlayPositions"
        [cdkConnectedOverlayViewportMargin]="8" [cdkConnectedOverlayScrollStrategy]="scrollStrategy" (detach)="focused.set(false)"
      >
        <div class="ys__menu" #menu>
          @if (loading()) {
            <div class="ys__empty">Searching…</div>
          } @else {
            @for (it of results(); track it.itemCode; let i = $index) {
              <button
                type="button"
                class="ys__option"
                [class.ys__option--hl]="i === highlightIndex()"
                (mouseenter)="highlightIndex.set(i)"
                (mousedown)="$event.preventDefault(); pick(it)"
              >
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
    }
    }
  `,
})
export class YarnSearchField {
  field = input.required<FieldDef>();

  protected store = inject(WizardStore);
  private inventory = inject(Inventory);

  protected search = signal('');
  protected focused = signal(false);
  protected loading = signal(false);
  protected results = signal<YarnSearchResult[]>([]);

  private trigger = viewChild<ElementRef<HTMLInputElement>>('trigger');
  private menuEl = viewChild<ElementRef<HTMLElement>>('menu');

  /** Keyboard-highlighted row in the results list. */
  protected highlightIndex = signal(0);

  constructor() {
    // Keeps the highlighted row in view as the arrows move it past the
    // edge of the list's own scroll (same as DynamicField's dropdowns).
    effect(() => {
      const idx = this.highlightIndex();
      const menu = this.menuEl()?.nativeElement;
      if (!menu) return;
      setTimeout(() => menu.querySelectorAll<HTMLElement>('.ys__option')[idx]?.scrollIntoView({ block: 'nearest' }), 0);
    });
  }

  protected readonly overlayPositions = [
    { originX: 'start' as const, originY: 'bottom' as const, overlayX: 'start' as const, overlayY: 'top' as const, offsetY: 4 },
    { originX: 'start' as const, originY: 'top' as const, overlayX: 'start' as const, overlayY: 'bottom' as const, offsetY: -4 },
  ];

  protected triggerWidth = computed(() => {
    const el = this.trigger()?.nativeElement;
    return el ? el.getBoundingClientRect().width : 300;
  });

  protected selected = computed(() => this.store.value(this.field().key) as string | null);

  private modeKey = computed(() => `${this.field().key}Mode`);
  protected mode = computed<'new' | 'existing' | null>(() => {
    const m = this.store.value(this.modeKey());
    if (m === 'new' || m === 'existing') return m;
    return this.selected() ? 'existing' : null;
  });
  /** Without a "Start new" option the picker is the whole control. */
  protected showPicker = computed(() => !this.field().startNewOption || this.mode() === 'existing');

  /**
   * Switching to "Start new" after a yarn was copied in starts the form
   * over -- leaving that yarn's values behind would make "new" a copy in
   * all but name. Choosing it again, or before anything was copied,
   * changes nothing else.
   */
  protected setMode(m: 'new' | 'existing'): void {
    if (m === this.mode()) return;
    if (m === 'new' && this.selected()) {
      this.store.load({ [this.modeKey()]: 'new' });
      return;
    }
    this.store.setValue(this.modeKey(), m);
  }

  private timer: ReturnType<typeof setTimeout> | undefined;
  private closeTimer?: ReturnType<typeof setTimeout>;

  // Keeps the open menu attached to its field while the wizard's own panel
  // scrolls (that panel is registered with cdkScrollable in
  // item-wizard.html -- without it the CDK only hears window scrolls and
  // the menu stayed put on screen while its field moved away), and closes
  // it once the field scrolls out of view rather than leaving it floating
  // over the header or footer. One instance per component: a strategy
  // can't be shared between overlays, and each of these components only
  // ever renders one menu at a time.
  protected readonly scrollStrategy = inject(Overlay).scrollStrategies.reposition({ autoClose: true });

  protected onSearch(q: string): void {
    this.search.set(q);
    this.focused.set(true);
    this.highlightIndex.set(0);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.runSearch(q), 250);
  }

  private async runSearch(q: string): Promise<void> {
    if (q.trim().length < 2) { this.results.set([]); return; }
    this.loading.set(true);
    try {
      // Two catalogs: Dyed's Oracle base-yarn lookup and the Datatex yarn
      // list. Neither is scoped by form/item type — see the note on
      // searchApparelItems.
      const source = this.field().searchSource;
      const items =
        source === 'apparel'
          ? await this.inventory.searchApparelItems(q, this.field().searchItemTypes)
          : source === 'oracleAny'
            ? await this.inventory.searchBaseItems(q)
            : await this.inventory.searchDyedBaseItems(q);
      this.results.set(items);
      this.highlightIndex.set(0);
    } finally {
      this.loading.set(false);
    }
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
    // The oid too -- the copy effects key off it, so leaving it set meant
    // re-picking the same yarn after a clear never copied it again.
    this.store.setValue(`${this.field().key}Oid`, null);
  }

  /**
   *  ↓ / ↑        open the list, then move the highlight (wraps)
   *  Home / End   first / last result
   *  Enter        pick the highlighted result
   *  Esc          close the list, keep focus here
   */
  protected onKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey) return; // Ctrl+Enter is the wizard's Continue
    const list = this.results();
    const open = this.focused();
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault();
        if (!open) {
          this.focused.set(true);
          return;
        }
        if (list.length) {
          const d = event.key === 'ArrowDown' ? 1 : -1;
          this.highlightIndex.update((i) => (i + d + list.length) % list.length);
        }
        return;
      case 'Home':
      case 'End':
        if (!open || !list.length) return;
        event.preventDefault();
        this.highlightIndex.set(event.key === 'Home' ? 0 : list.length - 1);
        return;
      case 'Enter': {
        if (!open || this.loading()) return;
        const chosen = list[this.highlightIndex()];
        if (chosen) {
          event.preventDefault();
          this.pick(chosen);
        }
        return;
      }
      case 'Escape':
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          this.focused.set(false);
        }
        return;
    }
  }

  protected closeSoon(): void {
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => this.focused.set(false), 150);
  }

  /** Cancels a close still pending from a blur a moment ago. */
  protected onFocus(): void {
    clearTimeout(this.closeTimer);
    this.focused.set(true);
  }
}