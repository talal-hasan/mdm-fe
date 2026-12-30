import { Component, computed, ElementRef, inject, signal, viewChild } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { Permission } from '../../core/auth/permission';
import { Access } from '../../core/auth/access';
import { SourceContext } from '../../core/auth/source-context';
import { InventoryListStore } from './inventory-list.store';
import { ItemDetailPanel } from '../item-detail-panel/item-detail-panel';
import { CmsInventoryList } from '../cms/cms-inventory-list';
import { Router } from '@angular/router';
import { exportItemsToExcel } from './item-list-tools';

@Component({
  selector: 'app-inventory-list',
  imports: [DecimalPipe, ScrollingModule, ItemDetailPanel, CmsInventoryList],
  providers: [InventoryListStore],
  templateUrl: './inventory-list.html',
  styleUrl: './inventory-list.scss',
  host: { '(document:click)': 'closeColsOnOutsideClick($event)' },
})
export class InventoryList {
  protected store = inject(InventoryListStore);
  protected perms = inject(Permission);
  // "+ New item" is offered per system: what the user may create in the
  // list they are looking at (see core/auth/access.ts).
  protected access = inject(Access);
  protected sourceCtx = inject(SourceContext);
  // Datatex lists carry an Item type column (itemTypeCode).
  protected isDatatex = computed(() => this.sourceCtx.active() === 'datatex-apparel');
  private router = inject(Router);
  protected readonly optionalColumns = [
    { key: 'uom', label: 'UOM' },
    { key: 'modified', label: 'Modified' },
    { key: 'itemStage', label: 'Stage' },
    { key: 'isActive', label: 'Active' },
  ];
  protected readonly pageSizes = [25, 50, 100];

  protected visible = signal<Set<string>>(new Set(['modified', 'itemStage']));
  protected showCols = signal(false);
  private colsMenu = viewChild<ElementRef<HTMLElement>>('colsMenu');

  /** The Columns menu closes on any click outside it (its toggle button
   *  sits inside the same wrapper, so it still opens and closes it). */
  protected closeColsOnOutsideClick(event: MouseEvent): void {
    if (!this.showCols()) return;
    const el = this.colsMenu()?.nativeElement;
    if (el && !el.contains(event.target as Node)) this.showCols.set(false);
  }
  protected selectedOid = signal<number | null>(null);

  private timer: ReturnType<typeof setTimeout> | undefined;

  protected onText(key: 'itemCode' | 'description', value: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.store.patchFilters({ [key]: value || undefined }), 300);
  }

  protected onActive(value: string): void {
    this.store.patchFilters({ active: value === '' ? undefined : value === 'true' });
  }

  /** Clears a search field instantly (no debounce wait) — the ✕ button
   *  next to it. */
  protected clearFilter(key: 'itemCode' | 'description', input: HTMLInputElement): void {
    clearTimeout(this.timer);
    input.value = '';
    this.store.patchFilters({ [key]: undefined });
  }

  protected isVisible = (key: string): boolean => this.visible().has(key);

  protected toggleCol(key: string): void {
    this.visible.update((s) => {
      const next = new Set(s);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }

  protected stageClass(stage: string): string {
    const s = stage?.toUpperCase();
    if (s === 'APPROVED') return 'ok';
    if (s?.startsWith('PENDING')) return 'warn';
    return 'muted';
  }

  protected openDetail(oid: number): void {
    this.selectedOid.set(oid);
  }

  protected exporting = signal(false);
  protected exportError = signal<string | null>(null);
  protected exported = signal(0);

  /** Downloads every item matching the filters, not just the rows loaded. */
  protected async exportExcel(): Promise<void> {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.exportError.set(null);
    this.exported.set(0);
    const datatex = this.isDatatex();
    try {
      const items = await this.store.exportRows((n) => this.exported.set(n));
      await exportItemsToExcel(items, {
        datatex,
        baseName: datatex ? 'datatex-inventory-items' : 'oracle-inventory-items',
      });
    } catch {
      this.exportError.set('Could not create the Excel file. Please try again.');
    } finally {
      this.exporting.set(false);
    }
  }

  protected newItem() { this.router.navigate(['/inventory/new']); }
}
