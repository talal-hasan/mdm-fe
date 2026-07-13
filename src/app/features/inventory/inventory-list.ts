import { Component, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { Permission } from '../../core/auth/permission';
import { InventoryListStore } from './inventory-list.store';
import { ItemDetailPanel } from '../item-detail-panel/item-detail-panel';
import { Router } from '@angular/router';

@Component({
  selector: 'app-inventory-list',
  imports: [DecimalPipe, ScrollingModule, ItemDetailPanel],
  providers: [InventoryListStore],
  templateUrl: './inventory-list.html',
  styleUrl: './inventory-list.scss',
})
export class InventoryList {
  protected store = inject(InventoryListStore);
  protected perms = inject(Permission);
  private router = inject(Router);
  protected readonly createPerms = [
    'item.create.ECRU',
    'item.create.DYED',
    'item.create.TWISTING',
    'item.create.COVERING',
  ];
  protected readonly optionalColumns = [
    { key: 'itemType', label: 'Type' },
    { key: 'uom', label: 'UOM' },
    { key: 'modified', label: 'Modified' },
    { key: 'itemStage', label: 'Stage' },
  ];
  protected readonly pageSizes = [25, 50, 100];

  protected visible = signal<Set<string>>(new Set(['itemType', 'modified', 'itemStage']));
  protected showCols = signal(false);
  protected selectedOid = signal<number | null>(null);

  private timer: ReturnType<typeof setTimeout> | undefined;

  protected onText(key: 'itemCode' | 'description', value: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.store.patchFilters({ [key]: value || undefined }), 300);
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

  protected newItem() { this.router.navigate(['/inventory/new']); }
}