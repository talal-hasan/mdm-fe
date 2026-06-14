import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Permission } from '../auth/permission';

interface NavItem {
  label: string;
  link: string;
  perms: string[];
}

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
})
export class Shell {
  protected perms = inject(Permission);

  protected readonly pageSize = 3;
  protected page = signal(0);

  private readonly nav: NavItem[] = [
    { label: 'Inventory', link: '/inventory', perms: ['item.view'] },
    { label: 'Requested items', link: '/requested', perms: ['request.view.own', 'request.view.all'] },
    { label: 'Master data', link: '/master-data', perms: ['masterdata.manage'] },
    { label: 'Approvals', link: '/approvals', perms: ['item.approve.L1', 'item.approve.L2', 'item.approve.steward'] },
  ];

  protected visibleNav = computed(() => {
    const roles = this.perms.roles();
    return this.nav.filter((n) => n.perms.some((p) => roles.includes(p)));
  });

  protected pages = computed(() => {
    const items = this.visibleNav();
    const out: NavItem[][] = [];
    for (let i = 0; i < items.length; i += this.pageSize) out.push(items.slice(i, i + this.pageSize));
    return out;
  });
  protected pageCount = computed(() => Math.max(1, this.pages().length));
  protected canPrev = computed(() => this.page() > 0);
  protected canNext = computed(() => this.page() < this.pageCount() - 1);

  protected role = computed(() => this.perms.roles()[0] ?? 'user');
  protected initials = computed(() => (this.perms.username() || 'dev').slice(0, 2).toUpperCase());

  constructor() {
    effect(() => {
      if (this.page() > this.pageCount() - 1) this.page.set(0);
    });
  }

  protected prev(): void {
    if (this.canPrev()) this.page.update((p) => p - 1);
  }

  protected next(): void {
    if (this.canNext()) this.page.update((p) => p + 1);
  }
}