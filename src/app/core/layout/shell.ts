import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../auth/auth';
import { Permission, YARN_ROLES } from '../auth/permission';
import { SourceContext } from '../auth/source-context';
import { SECTION_ORDER, homeSection } from '../auth/sections';

const YARN_ROLE_TITLES: Record<string, string> = {
  [YARN_ROLES.admin]: 'Yarn Admin',
  [YARN_ROLES.oracleRequestor]: 'Oracle Requestor',
  [YARN_ROLES.oracleApprover]: 'Oracle Approver',
  [YARN_ROLES.datatexRequestor]: 'Datatex Requestor',
  [YARN_ROLES.datatexApprover]: 'Datatex Approver',
  [YARN_ROLES.sustainability]: 'Sustainability',
};
const YARN_ROLE_ORDER = Object.keys(YARN_ROLE_TITLES);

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
  protected sourceCtx = inject(SourceContext);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  // Only the systems this user's roles open (one locks them, several let
  // them switch between just those).
  protected readonly sources = this.sourceCtx.options;

  /** Confirmation state for the sign-out control — one click arms it, the
   *  second signs out. Cheaper than a dialog for a single destructive
   *  action, and it can't be triggered by a stray click. */
  protected confirmSignOut = signal(false);

  protected readonly pageSize = 3;
  protected page = signal(0);

  // Same role rules as the routes themselves (core/auth/sections.ts), so
  // the menu never offers a screen its guard would refuse.
  private readonly nav: NavItem[] = SECTION_ORDER.map((s) => ({ label: s.label, link: s.link, perms: s.roles }));

  /** Where the brand logo goes: this user's own landing screen. */
  protected homeLink = computed(() => homeSection(this.perms)?.link ?? '/');

  protected visibleNav = computed(() => {
    const roles = this.perms.roles();
    const isCms = this.sourceCtx.active() === 'cms';
    // In CMS, /approvals rendered the Banned Chemicals page; that list now
    // lives as a Master data tab, so CMS users get no menu entry for it.
    return this.nav
      .filter((n) => n.perms.some((p) => roles.includes(p)))
      .filter((n) => !(isCms && n.link === '/approvals'));
  });

  // Code up to line 42, when effect() ws uncommented in constructor, was causing an error when the page count was 0. The effect() was trying to set the page to 0 when it was already 0, which caused an infinite loop. I commented it out for now, but we may need to revisit this logic later.
  // protected pages = computed(() => {
  //   const items = this.visibleNav();
  //   const out: NavItem[][] = [];
  //   for (let i = 0; i < items.length; i += this.pageSize) out.push(items.slice(i, i + this.pageSize));
  //   return out;
  // });
  // protected pageCount = computed(() => Math.max(1, this.pages().length));

  protected pages = computed(() => {
    const items = this.visibleNav();
    const out: NavItem[][] = [];
    for (let i = 0; i < items.length; i += this.pageSize) out.push(items.slice(i, i + this.pageSize));
    return out;
  });

  protected pageCount = computed(() => Math.max(1, this.pages().length));

  // Replace the effect with this computed — no writes, no loop
  protected safePage = computed(() => Math.min(this.page(), this.pageCount() - 1));
  // protected canPrev = computed(() => this.page() > 0);
  // protected canNext = computed(() => this.page() < this.pageCount() - 1);
  protected canPrev = computed(() => this.safePage() > 0);
  protected canNext = computed(() => this.safePage() < this.pageCount() - 1);

  // The badge under the user's name. A Yarn role reads as a title ("Oracle
  // Requestor"); anything else falls back to the first role as before --
  // which for a Yarn user would otherwise be Keycloak's own
  // "default-roles-mdm" or "offline_access".
  protected role = computed(() => {
    const roles = this.perms.roles();
    const yarn = YARN_ROLE_ORDER.filter((r) => roles.includes(r));
    if (!yarn.length) return roles[0] ?? 'user';
    const first = YARN_ROLE_TITLES[yarn[0]];
    return yarn.length > 1 ? `${first} +${yarn.length - 1}` : first;
  });
  protected initials = computed(() => (this.perms.username() || 'dev').slice(0, 2).toUpperCase());

  // constructor() {
  //   // effect(() => {
  //   //   if (this.page() > this.pageCount() - 1) this.page.set(0);
  //   // });
  // }

  /** Clears the session (tokens + their sessionStorage copy, and the
   *  refresh timer) and returns to the login screen. AuthService.logout()
   *  already did all of that — nothing was calling it. */
  protected signOut(): void {
    if (!this.confirmSignOut()) {
      this.confirmSignOut.set(true);
      setTimeout(() => this.confirmSignOut.set(false), 4000);
      return;
    }
    this.confirmSignOut.set(false);
    this.auth.logout();
    void this.router.navigate(['/login']);
  }

  protected prev(): void {
    if (this.canPrev()) this.page.update((p) => p - 1);
  }

  protected next(): void {
    if (this.canNext()) this.page.update((p) => p + 1);
  }
}
