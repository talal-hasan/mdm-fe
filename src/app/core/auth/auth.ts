import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

interface ParsedToken {
  preferred_username?: string;
  name?: string;
  exp?: number;
  realm_access?: { roles?: string[] };
  resource_access?: Record<string, { roles?: string[] }>;
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number; // seconds
  refresh_expires_in: number;
  token_type: string;
}

const STORAGE_KEY = 'mdm_auth_tokens';

/**
 * Direct username/password login against Keycloak's token endpoint (the
 * "Resource Owner Password Credentials" / ROPC grant), instead of the usual
 * browser-redirect + PKCE flow.
 *
 * Why: PKCE requires crypto.subtle, which browsers only expose on HTTPS or
 * localhost — this app is currently served over plain HTTP from a raw IP,
 * so the standard flow can't work until that's fixed (see deployment notes).
 * ROPC needs no redirect and no crypto.subtle, so it works today.
 *
 * Tradeoff: the app itself handles the raw password briefly in memory to
 * POST it to Keycloak — normal OIDC redirect flow avoids this entirely.
 * Fine for an internal tool behind your own Keycloak; worth reverting to
 * the redirect+PKCE flow (already built — see keycloak.providers.ts) once
 * this is served over HTTPS.
 *
 * Also requires "Direct Access Grants" enabled on the mdm-web client in
 * Keycloak — Admin Console → Clients → mdm-web → Settings → Capability config.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);

  private readonly accessToken = signal<string | null>(null);
  private readonly refreshToken = signal<string | null>(null);
  private readonly tokenParsed = signal<ParsedToken | null>(null);
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  readonly isAuthenticated = computed(() => !!this.accessToken());
  /**
   * Realm roles plus EVERY client's roles under resource_access — not just
   * environment.keycloak.clientId (mdm-web). The CMS side of Keycloak
   * issues its roles (CMS_ADMIN, CMS_VERIFIER, etc.) under a resource
   * server client ("mdm-cms-service"), which is a different audience than
   * the login client, so keying on one client id silently dropped them.
   * Role *names* are unique enough across this realm's setup that merging
   * every client's roles together is safe and avoids re-breaking this the
   * next time a client/audience is added or renamed on the Keycloak side.
   */
  readonly roles = computed<string[]>(() => {
    const t = this.tokenParsed();
    const realm = t?.realm_access?.roles ?? [];
    const client = Object.values(t?.resource_access ?? {}).flatMap((r) => r.roles ?? []);
    return [...new Set([...realm, ...client])];
  });
  readonly username = computed(() => this.tokenParsed()?.preferred_username ?? '');
  readonly fullName = computed(() => this.tokenParsed()?.name ?? this.username());

  constructor() {
    this.restoreFromStorage();
  }

  /** Current bearer token, for the HTTP interceptor to attach. */
  getToken(): string | null {
    return this.accessToken();
  }

  async login(username: string, password: string): Promise<{ ok: boolean; error?: string }> {
    const body = new URLSearchParams({
      grant_type: 'password',
      client_id: environment.keycloak.clientId,
      username,
      password,
      // Keycloak only puts realm_access/resource_access into the token if
      // the "roles" client scope is either Default on this client, or
      // explicitly requested here — 'openid' alone got tokens back with
      // NEITHER claim present at all (confirmed: a plain Oracle test user's
      // decoded token had no realm_access/resource_access keys whatsoever,
      // not even null ones, and scope came back as "openid email profile").
      // Requesting it explicitly works regardless of whether "roles" ends
      // up Default or Optional on the Keycloak side.
      scope: 'openid roles',
    });

    try {
      const res = await firstValueFrom(
        this.http.post<TokenResponse>(
          `${environment.keycloak.url}/realms/${environment.keycloak.realm}/protocol/openid-connect/token`,
          body.toString(),
          { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
        ),
      );
      this.applyTokens(res);
      return { ok: true };
    } catch (err: unknown) {
      const detail = (err as { error?: { error_description?: string; error?: string } })?.error;
      const message = detail?.error_description || detail?.error || 'Login failed. Please check your credentials.';
      return { ok: false, error: message };
    }
  }

  logout(): void {
    clearTimeout(this.refreshTimer);
    this.accessToken.set(null);
    this.refreshToken.set(null);
    this.tokenParsed.set(null);
    sessionStorage.removeItem(STORAGE_KEY);
  }

  private applyTokens(res: TokenResponse): void {
    this.accessToken.set(res.access_token);
    this.refreshToken.set(res.refresh_token);
    this.tokenParsed.set(decodeJwt(res.access_token));

    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
      accessToken: res.access_token,
      refreshToken: res.refresh_token,
      expiresAt: Date.now() + res.expires_in * 1000,
    }));

    this.scheduleRefresh(res.expires_in);
  }

  private scheduleRefresh(expiresInSeconds: number): void {
    clearTimeout(this.refreshTimer);
    // Refresh 30s before actual expiry, but never schedule something negative/instant.
    const delay = Math.max((expiresInSeconds - 30) * 1000, 5000);
    this.refreshTimer = setTimeout(() => void this.refreshNow(), delay);
  }

  private inflightRefresh: Promise<boolean> | null = null;

  /**
   * Gets a fresh access token right now -- the scheduled refresh uses it
   * too, and so does the HTTP layer when the API answers 401 (a token that
   * expired while the tab slept, or whose roles changed). Callers that ask
   * at the same moment share one request, so a burst of failing calls does
   * not fire a burst of refreshes. Resolves false, after signing out, when
   * the session can't be renewed.
   */
  refreshNow(): Promise<boolean> {
    if (!this.inflightRefresh) {
      this.inflightRefresh = this.refresh().finally(() => {
        this.inflightRefresh = null;
      });
    }
    return this.inflightRefresh;
  }

  private async refresh(): Promise<boolean> {
    const rt = this.refreshToken();
    if (!rt) return false;

    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: environment.keycloak.clientId,
      refresh_token: rt,
    });

    try {
      const res = await firstValueFrom(
        this.http.post<TokenResponse>(
          `${environment.keycloak.url}/realms/${environment.keycloak.realm}/protocol/openid-connect/token`,
          body.toString(),
          { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
        ),
      );
      this.applyTokens(res);
      return true;
    } catch {
      // Refresh token expired/invalid — force a fresh login.
      this.logout();
      return false;
    }
  }

  private restoreFromStorage(): void {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    try {
      const saved = JSON.parse(raw) as { accessToken: string; refreshToken: string; expiresAt: number };
      const remainingMs = saved.expiresAt - Date.now();
      if (remainingMs <= 0) {
        sessionStorage.removeItem(STORAGE_KEY);
        return;
      }
      this.accessToken.set(saved.accessToken);
      this.refreshToken.set(saved.refreshToken);
      this.tokenParsed.set(decodeJwt(saved.accessToken));
      this.scheduleRefresh(Math.floor(remainingMs / 1000));
    } catch {
      sessionStorage.removeItem(STORAGE_KEY);
    }
  }
}

function decodeJwt(token: string): ParsedToken | null {
  try {
    const payload = token.split('.')[1];
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0'))
        .join(''),
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}