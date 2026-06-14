import { Component, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { Permission } from '../../core/auth/permission';
import { InventoryListStore } from './inventory-list.store';
import { ItemStatus } from './inventory.types';
import { Router } from '@angular/router';

@Component({
  selector: 'app-inventory-list',
  imports: [DatePipe, DecimalPipe, ScrollingModule],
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
    { key: 'finish', label: 'Finish' },
    { key: 'group', label: 'Group' },
    { key: 'modified', label: 'Modified' },
    { key: 'status', label: 'Status' },
  ];
  protected readonly pageSizes = [25, 50, 100];
 
  protected visible = signal<Set<string>>(new Set(['finish', 'modified', 'status']));
  protected showCols = signal(false);
 
  private timer: ReturnType<typeof setTimeout> | undefined;
 
  protected onText(key: 'itemCode' | 'description', value: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.store.patchFilters({ [key]: value || undefined }), 300);
  }
 
  protected onSelect(key: 'finish' | 'group', value: string): void {
    this.store.patchFilters({ [key]: value || undefined });
  }
 
  protected isVisible = (key: string): boolean => this.visible().has(key);
 
  protected toggleCol(key: string): void {
    this.visible.update((s) => {
      const next = new Set(s);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }
 
  protected statusClass(s: ItemStatus): string {
    return s === 'Active' ? 'ok' : s === 'PendingL2' ? 'warn' : 'muted';
  }
 
  protected statusLabel(s: ItemStatus): string {
    return s === 'PendingL2' ? 'Pending L2' : s;
  }

  protected newItem() { this.router.navigate(['/inventory/new']); }
}
