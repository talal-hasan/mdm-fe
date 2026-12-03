import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { Permission } from './permission';

const STORAGE_KEY = 'mdm.activeSource';
const DEFAULT_SOURCE = 'oracle';

export interface SourceOption {
  id: string;
  label: string;
}

// Kept here (not imported from the item-wizard feature's SEGMENTS) so core
// doesn't depend on a feature module. Same erpSource values/intent though.
export const SOURCES: SourceOption[] = [
  { id: 'oracle', label: 'Hosiery' },
  { id: 'datatex-apparel', label: 'Apparel' },
];

// Only ever offered to a user whose roles open it (see Permission.sources).
const CMS_SOURCE: SourceOption = { id: 'cms', label: 'CMS' };

/**
 * Resolves which source (oracle / datatex-apparel / cms) should drive list
 * and wizard data right now.
 *
 * - `options` is what the user's roles allow (Permission.sources): one
 *   source locks them to it, several let them switch between just those,
 *   and none at all (e.g. an admin account like thasan who needs to see
 *   both Hosiery and Apparel) leaves them free to use either.
 * - Their choice is persisted in localStorage so it survives navigation and
 *   reloads, and defaults to 'oracle' the first time. A stored choice the
 *   user's roles no longer allow (another account used this browser, or a
 *   role was withdrawn) is ignored rather than trusted.
 */
@Injectable({ providedIn: 'root' })
export class SourceContext {
  private perms = inject(Permission);

  private chosen = signal<string>(this.readStored() ?? DEFAULT_SOURCE);

  /** The sources this user may use, in menu order. Never empty. */
  readonly options = computed<SourceOption[]>(() => {
    const ids = this.perms.sources();
    if (!ids || !ids.length) return SOURCES;
    const known = [...SOURCES, CMS_SOURCE];
    return ids.map((id) => known.find((o) => o.id === id) ?? { id, label: id });
  });

  readonly canSwitch = computed(() => this.options().length > 1);

  readonly active = computed(() => {
    const opts = this.options();
    if (opts.length === 1) return opts[0].id;
    const c = this.chosen();
    return opts.some((o) => o.id === c) ? c : opts[0].id;
  });

  constructor() {
    effect(() => {
      if (this.canSwitch()) {
        this.writeStored(this.active());
      }
    });
  }

  setActive(source: string): void {
    if (!this.canSwitch()) return; // locked users can't switch
    if (!this.options().some((o) => o.id === source)) return; // not one of theirs
    this.chosen.set(source);
  }

  private readStored(): string | null {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }

  private writeStored(source: string): void {
    try {
      localStorage.setItem(STORAGE_KEY, source);
    } catch {
      // ignore — storage unavailable (private browsing, etc.); the choice
      // just won't survive a reload
    }
  }
}
