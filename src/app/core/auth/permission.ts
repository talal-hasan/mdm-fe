import { Injectable, effect, inject, signal } from '@angular/core';
import { KEYCLOAK_EVENT_SIGNAL } from 'keycloak-angular';
import Keycloak from 'keycloak-js';
import { environment } from '../../../environments/environment';

interface ParsedToken {
  preferred_username?: string;
  realm_access?: { roles?: string[] };
  resource_access?: Record<string, { roles?: string[] }>;
}

@Injectable({ providedIn: 'root' })
export class Permission {
  private readonly keycloak = inject(Keycloak, { optional: true });
  private readonly event = inject(KEYCLOAK_EVENT_SIGNAL, { optional: true });

  readonly roles = signal<string[]>(environment.authEnabled ? [] : DEV_ROLES);
  readonly username = signal<string>(environment.authEnabled ? '' : 'dev');

  constructor() {
  if (!environment.authEnabled || !this.keycloak) return;
  console.log('Permission: keycloak ready, token:', this.keycloak.tokenParsed);
  effect(() => {
    const evt = this.event?.();
    console.log('Permission: keycloak event fired', evt);
    const t = this.keycloak!.tokenParsed as ParsedToken | undefined;
    this.roles.set(this.readRoles(t));
    this.username.set(t?.preferred_username ?? '');
  });
}

  can(p: string): boolean {
    if (!environment.authEnabled) return true;
    return this.readRoles(this.keycloak?.tokenParsed as ParsedToken | undefined).includes(p);
  }

  canAny(permissions: string[]): boolean {
    if (!environment.authEnabled) return true;
    const owned = this.readRoles(this.keycloak?.tokenParsed as ParsedToken | undefined);
    return permissions.some((p) => owned.includes(p));
  }

  private readRoles(t: ParsedToken | undefined): string[] {
    const realm = t?.realm_access?.roles ?? [];
    const client = t?.resource_access?.[this.keycloak?.clientId ?? '']?.roles ?? [];
    return [...new Set([...realm, ...client])];
  }
}

const DEV_ROLES = ['item.view', 'item.create.ECRU', 'masterdata.manage', 'request.view.all', 'item.approve.L1'];