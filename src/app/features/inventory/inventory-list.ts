import { Component, inject } from '@angular/core';
import { Permission } from '../../core/auth/permission';

@Component({
  selector: 'app-inventory-list',
  imports: [],
  templateUrl: './inventory-list.html',
  styleUrl: './inventory-list.scss',
})
export class InventoryList {
  protected perms = inject(Permission);
}
