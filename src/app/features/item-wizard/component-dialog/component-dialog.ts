import { Component, computed, inject, input, output, signal } from '@angular/core';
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
            autofocus
          />
          <div class="cd__results">
            @if (loading()) {
              <div class="cd__empty">Searching…</div>
            } @else {
              @for (it of results(); track it.itemCode) {
                <button type="button" class="cd__option" (click)="pick(it)">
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
            <button type="button" class="cd__btn cd__btn--primary" [disabled]="!lockOuterYarnOff() && !ratio()" (click)="confirm()">Add</button>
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

  add = output<ComponentRow>();
  cancel = output<void>();

  private inventory = inject(Inventory);

  protected search = signal('');
  protected loading = signal(false);
  protected results = signal<YarnSearchResult[]>([]);
  protected picked = signal<YarnSearchResult | null>(null);
  protected ratio = signal(100);
  protected isOuterYarn = signal(false);

  private timer: ReturnType<typeof setTimeout> | undefined;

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
    const items = await this.inventory.searchInventoryItems(q);
    this.results.set(items);
    this.loading.set(false);
  }

  protected pick(item: YarnSearchResult): void {
    this.picked.set(item);
    if (this.lockOuterYarnOff()) this.isOuterYarn.set(false);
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