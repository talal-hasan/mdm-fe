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

/**
 * Resolves which source (oracle / datatex-apparel) should drive list and
 * wizard data right now.
 *
 * - Users with a source:<x> Keycloak role are locked to that source —
 *   `canSwitch` is false and `active` always reflects their role.
 * - Users without one (e.g. an admin account like thasan who needs to see
 *   both) can switch freely; their choice is persisted in localStorage so
 *   it survives navigation and reloads, and defaults to 'oracle' the first
 *   time.
 */
@Injectable({ providedIn: 'root' })
export class SourceContext {
  private perms = inject(Permission);

  private chosen = signal<string>(this.readStored() ?? DEFAULT_SOURCE);

  readonly canSwitch = computed(() => this.perms.source() === null);
  readonly active = computed(() => this.perms.source() ?? this.chosen());

  constructor() {
    effect(() => {
      if (this.canSwitch()) {
        this.writeStored(this.chosen());
      }
    });
  }

  setActive(source: string): void {
    if (!this.canSwitch()) return; // locked users can't switch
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
