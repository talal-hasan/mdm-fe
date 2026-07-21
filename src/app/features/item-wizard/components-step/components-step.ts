import { Component, computed, inject, output, signal } from '@angular/core';
import { WizardStore } from '../wizard-store';
import { ComponentRow } from '../wizard.types';

@Component({
  selector: 'app-components-step',
  styleUrl: './components-step.scss',
  template: `
    @let table = store.currentConfig()?.componentTable;

    @if (table) {
      <div class="cs">
        @if (table.innerYarnKey) {
          <div class="cs__inner">
            <div class="cs__innerHead">
              <span class="cs__innerLabel">Inner yarn <span class="cs__req">•</span></span>
              <span class="cs__innerHint">Select the inner yarn first — it seeds the first component at 100%.</span>
            </div>
            @if (innerYarnRow()) {
              <div class="cs__innerChosen">
                <span class="cs__innerCode">{{ innerYarnRow()!.itemCode }}</span>
                <span class="cs__innerDesc">{{ innerYarnRow()!.description }}</span>
                <button type="button" class="cs__innerClear" (click)="clearInnerYarn()">Change</button>
              </div>
            } @else {
              <button type="button" class="cs__innerPick" (click)="openInnerDialog.emit()">
                <span class="cs__plus">+</span> Select inner yarn
              </button>
            }
          </div>
        }

        <div class="cs__head">
          <h3 class="cs__title">{{ table.innerYarnKey ? 'Outer yarns' : 'Components' }}</h3>
          @if (rows().length < table.maxRows && canAddOuter()) {
            <button type="button" class="cs__add" (click)="openDialog.emit()">
              <span class="cs__plus">+</span> Add component
            </button>
          }
        </div>

        @if (!rows().length) {
          <div class="cs__empty">
            <span class="cs__emptyIcon">⬡</span>
            <p>{{ table.innerYarnKey ? 'Select an inner yarn to begin.' : 'No components added yet.' }}</p>
            <p class="cs__emptySub">
              {{ table.innerYarnKey
                ? 'Then add outer yarns and set their ratios.'
                : 'Click "+ Add component" to search and link an inventory yarn.' }}
            </p>
          </div>
        } @else {
          <table class="cs__table">
            <thead>
              <tr>
                @if (table.columns.includes('itemCode')) { <th>Item code</th> }
                @if (table.columns.includes('description')) { <th>Description</th> }
                @if (table.columns.includes('ratio')) { <th class="cs__th--num">Ratio %</th> }
                @if (table.columns.includes('isOuterYarn')) { <th>Outer yarn</th> }
                <th></th>
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track $index; let idx = $index) {
                <tr [class.cs__row--inner]="isInnerYarnRow(idx)" [class.cs__row--locked]="row.locked">
                  @if (table.columns.includes('itemCode')) {
                    <td><span class="cs__itemCode">{{ row.itemCode ?? '—' }}</span></td>
                  }
                  @if (table.columns.includes('description')) {
                    <td class="cs__descCell">{{ row.description }}</td>
                  }
                  @if (table.columns.includes('ratio')) {
                    <td class="cs__numCell">
                      @if (table.editable) {
                        <input
                          type="number"
                          min="0"
                          max="100"
                          class="cs__ratioInput"
                          [value]="row.ratio ?? 0"
                          (input)="onRatioInput(idx, +$any($event.target).value)"
                        />
                      } @else {
                        <span class="cs__pill">{{ row.ratio ?? '—' }}%</span>
                      }
                    </td>
                  }
                  @if (table.columns.includes('isOuterYarn')) {
                    <td>
                      @if (isInnerYarnRow(idx)) {
                        <span class="cs__tag cs__tag--inner">Inner</span>
                      } @else {
                        <label class="cs__check">
                          <input
                            type="checkbox"
                            [checked]="!!row.isOuterYarn"
                            (change)="store.updateComponent(idx, { isOuterYarn: $any($event.target).checked })"
                          />
                          <span class="cs__checkBox"></span>
                        </label>
                      }
                    </td>
                  }
                  <td class="cs__actionCell">
                    @if (!row.locked) {
                      <button type="button" class="cs__remove" (click)="remove(idx)" aria-label="Remove">
                        ✕
                      </button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>

          @if (table.columns.includes('ratio')) {
            <div class="cs__footer">
              <div class="cs__totalBar">
                <div class="cs__totalFill" [style.width.%]="total() > 100 ? 100 : total()"
                     [class.cs__totalFill--bad]="total() > 100"></div>
              </div>
              <span class="cs__totalLabel" [class.cs__totalLabel--bad]="total() > 100 || total() <= 0">
                Total: {{ total() }}%
                @if (total() > 100) { <span class="cs__warn">⚠ Exceeds 100%</span> }
                @if (total() === 0) { <span class="cs__warn">⚠ Must be > 0</span> }
              </span>
            </div>
          }
        }
      </div>
    }
  `,
})
export class ComponentsStep {
  protected store = inject(WizardStore);

  openDialog = output<void>();
  openInnerDialog = output<void>();

  protected rows = computed(() => this.store.components());
  protected total = computed(() => this.store.componentsTotal());

  // The inner yarn is always the locked row 0 (when innerYarnKey config is set)
  protected innerYarnRow = computed(() => {
    const table = this.store.currentConfig()?.componentTable;
    if (!table?.innerYarnKey) return null;
    const first = this.rows()[0];
    return first?.locked ? first : null;
  });

  // Outer yarns can only be added once an inner yarn exists
  protected canAddOuter = computed(() => {
    const table = this.store.currentConfig()?.componentTable;
    if (!table?.innerYarnKey) return true; // non-covering types: always allowed
    return this.innerYarnRow() !== null;
  });

  protected isInnerYarnRow(index: number): boolean {
    const table = this.store.currentConfig()?.componentTable;
    return !!table?.innerYarnKey && index === 0 && this.rows()[0]?.locked === true;
  }

  protected clearInnerYarn(): void {
    // Removing the inner yarn clears all components — outer yarns depend on it
    this.store.setComponents([]);
  }

  protected remove(index: number): void {
    this.store.removeComponent(index);
    this.redistributeInnerYarnRatio();
  }

  protected onRatioInput(index: number, ratio: number): void {
    this.store.updateComponent(index, { ratio });
  }

  redistributeInnerYarnRatio(): void {
    const table = this.store.currentConfig()?.componentTable;
    if (!table?.innerYarnKey) return;
    const rows = this.rows();
    if (!rows.length || !rows[0].locked) return;
    const othersTotal = rows.slice(1).reduce((s, r) => s + (r.ratio || 0), 0);
    this.store.updateComponent(0, { ratio: Math.max(0, 100 - othersTotal) });
  }
}
