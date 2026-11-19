import { Component, effect, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { Inventory } from '../../inventory/inventory';
import { YarnSearchResult } from '../../inventory/inventory.types';
import { ComponentRow } from '../wizard.types';

@Component({
  selector: 'app-component-dialog',
  styleUrl: './component-dialog.scss',
  template: `
    <div class="cd__backdrop" (click)="cancel.emit()">
      <div class="cd__panel" (click)="$event.stopPropagation()">
        <h3 class="cd__title">{{ lockOuterYarnOff() ? 'Select inner yarn' : 'Add component' }}</h3>

        @if (!picked()) {
          <input
            class="cd__search"
            [value]="search()"
            placeholder="Search by description or item code…"
            (input)="onSearch($any($event.target).value)"
            (keydown)="onKey($event)"
            autofocus
          />
          <div class="cd__results" #resultsList>
            @if (loading()) {
              <div class="cd__empty">Searching…</div>
            } @else {
              @for (it of results(); track it.itemCode; let i = $index) {
                <button
                  type="button"
                  class="cd__option"
                  [class.cd__option--hl]="i === highlightIndex()"
                  (mouseenter)="highlightIndex.set(i)"
                  (click)="pick(it)"
                >
                  <span class="cd__code">{{ it.itemCode }}</span>
                  <span class="cd__desc">{{ it.description }}</span>
                </button>
              } @empty {
                <div class="cd__empty">{{ search().length < 2 ? 'Type 2+ characters…' : 'No matches' }}</div>
              }
            }
          </div>
        } @else {
          <div class="cd__chosen">
            <span class="cd__code">{{ picked()!.itemCode }}</span>
            <span class="cd__desc">{{ picked()!.description }}</span>
            <button type="button" class="cd__clear" (click)="picked.set(null)">Change</button>
          </div>

          @if (!lockOuterYarnOff()) {
            <label class="cd__field">
              Ratio
              <input
                #ratioInput
                type="number"
                min="0"
                max="100"
                [value]="ratio()"
                (input)="ratio.set(+$any($event.target).value)"
              />
            </label>

            <label class="cd__toggle">
              <input type="checkbox" [checked]="isOuterYarn()" (change)="isOuterYarn.set($any($event.target).checked)" />
              <span class="cd__toggleBox"></span>
              Is outer yarn
            </label>
          } @else {
            <p class="cd__note">Added as inner yarn at 100% — adjust ratio after adding outer yarns.</p>
          }

          <div class="cd__actions">
            <button type="button" class="cd__btn cd__btn--ghost" (click)="cancel.emit()">Cancel</button>
            <button type="button" class="cd__btn cd__btn--primary" (click)="confirm()">Add</button>
          </div>
        }
      </div>
    </div>
  `,
})
export class ComponentDialog {
  // When true, this row represents the Covering inner yarn — isOuterYarn is
  // forced false and disabled, since an inner yarn can never also be outer.
  lockOuterYarnOff = input(false);

  // Set for the Covering inner-yarn picker. The inner yarn has its own
  // candidate list server-side (elastomerics), which the generic inventory
  // search cannot express -- so that one case goes to the
  // /dyed-base-items endpoint instead, on innerYarn alone.
  innerYarn = input(false);

  // What is left of 100% across the components already added. Kept as an
  // input for the empty-table case, where the first component takes the
  // whole 100%.
  remainingRatio = input(100);

  add = output<ComponentRow>();
  cancel = output<void>();

  private inventory = inject(Inventory);

  protected search = signal('');
  protected loading = signal(false);
  protected results = signal<YarnSearchResult[]>([]);
  protected picked = signal<YarnSearchResult | null>(null);
  protected ratio = signal(0);
  private ratioSeeded = false;
  protected isOuterYarn = signal(false);

  private timer: ReturnType<typeof setTimeout> | undefined;

  /** Keyboard-highlighted row in the results list. */
  protected highlightIndex = signal(0);
  private resultsEl = viewChild<ElementRef<HTMLElement>>('resultsList');
  private ratioInput = viewChild<ElementRef<HTMLInputElement>>('ratioInput');

  constructor() {
    // Keeps the highlighted row in view as the arrows move it past the
    // edge of the list's own scroll.
    effect(() => {
      const idx = this.highlightIndex();
      const list = this.resultsEl()?.nativeElement;
      if (!list) return;
      setTimeout(() => list.querySelectorAll<HTMLElement>('.cd__option')[idx]?.scrollIntoView({ block: 'nearest' }), 0);
    });

    // Seeded once, on open, and only for the very first component — that
    // one is the whole item. Every later row is added at 0 and given its
    // share in the table, where the first row visibly gives up the
    // difference. Opening on the remainder instead would zero out the
    // first row the moment a second component was added.
    effect(() => {
      const rest = this.remainingRatio();
      if (this.ratioSeeded) return;
      this.ratioSeeded = true;
      if (rest >= 100) this.ratio.set(100);
    });
  }

  protected onSearch(q: string): void {
    this.search.set(q);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.runSearch(q), 250);
  }

  private async runSearch(q: string): Promise<void> {
    if (q.trim().length < 2) {
      this.results.set([]);
      return;
    }
    this.loading.set(true);
    const items =
      this.innerYarn()
        // No formType: scoping the inner-yarn list to COVERED/TWISTED
        // narrowed it to what those forms produce, when what is wanted is
        // the full elastomeric list. innerYarn alone selects that list.
        ? await this.inventory.searchBaseItems(q, undefined, true)
        : await this.inventory.searchInventoryItems(q);
    this.results.set(items);
    this.highlightIndex.set(0);
    this.loading.set(false);
  }

  /**
   *  ↓ / ↑        move the highlight (wraps)
   *  Home / End   first / last result
   *  Enter        pick the highlighted result
   */
  protected onKey(event: KeyboardEvent): void {
    const list = this.results();
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault();
        if (list.length) {
          const d = event.key === 'ArrowDown' ? 1 : -1;
          this.highlightIndex.update((i) => (i + d + list.length) % list.length);
        }
        return;
      case 'Home':
      case 'End':
        if (!list.length) return;
        event.preventDefault();
        this.highlightIndex.set(event.key === 'Home' ? 0 : list.length - 1);
        return;
      case 'Enter': {
        if (this.loading()) return;
        const chosen = list[this.highlightIndex()];
        if (chosen) {
          event.preventDefault();
          this.pick(chosen);
        }
        return;
      }
    }
  }

  protected pick(item: YarnSearchResult): void {
    this.picked.set(item);
    if (this.lockOuterYarnOff()) this.isOuterYarn.set(false);
    // Picking by keyboard carries on to the ratio rather than leaving
    // focus on a search box that is no longer there.
    setTimeout(() => this.ratioInput()?.nativeElement.focus(), 0);
  }

  protected confirm(): void {
    const item = this.picked();
    if (!item) return;
    this.add.emit({
      itemCode: item.itemCode,
      oid: item.oid,
      description: item.description,
      ratio: this.ratio(),
      isOuterYarn: this.lockOuterYarnOff() ? false : this.isOuterYarn(),
    });
  }
}