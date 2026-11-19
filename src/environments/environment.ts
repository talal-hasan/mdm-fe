// Reads runtime config from window.__env (set by assets/env.js, which
// docker-entrypoint.sh regenerates from real environment variables at
// container startup — see Dockerfile). Falls back to these hardcoded
// values only if window.__env wasn't loaded (shouldn't happen outside a
// broken deploy, since assets/env.js is always shipped in dist/).
import { CMS_UAT_API_BASE_URL, CMS_UAT_KEYCLOAK_URL, CMS_UAT_MODE } from '../app/core/config/cms-env-mode';

declare global {
  interface Window {
    __env?: {
      apiBaseUrl?: string;
      keycloakUrl?: string;
      keycloakRealm?: string;
      keycloakClientId?: string;
      authEnabled?: string | boolean;
      similarityApiBaseUrl?: string;
      cmsApiBaseUrl?: string;
    };
  }
}

const w = typeof window !== 'undefined' ? (window.__env ?? {}) : {};

export const environment = {
  production: true,
  authEnabled: w.authEnabled != null ? String(w.authEnabled) === 'true' : true,
  keycloak: {
    // Reads live (getter, not a plain value) so the CMS UAT toggle
    // (core/config/cms-env-mode.ts) can redirect Keycloak logins without a
    // rebuild — see that file for why. Off = whatever this deploy's env.js
    // already configures.
    get url(): string {
      return CMS_UAT_MODE ? CMS_UAT_KEYCLOAK_URL : w.keycloakUrl || 'http://10.111.0.100:9090';
    },
    realm: w.keycloakRealm || 'mdm',
    clientId: w.keycloakClientId || 'mdm-web',
  },
  get apiBaseUrl(): string {
    return CMS_UAT_MODE ? CMS_UAT_API_BASE_URL : w.apiBaseUrl || 'http://10.111.0.100:27598';
  },
  // Separate AI similarity-check service — different host/port from the
  // main API, not yet confirmed to be behind the same gateway. Adjust here
  // once that's settled; nothing else in the app needs to change.
  similarityApiBaseUrl: w.similarityApiBaseUrl || 'http://10.111.0.108:26301',
  // CMS (Dyes & Chemicals) — the CMS service moved behind the SAME host as
  // the core API, so this now defaults to apiBaseUrl rather than a service
  // of its own. It stays a separate key purely so a deployment can still
  // split them again without a code change; set CMS_API_BASE_URL only if
  // that happens. Every CMS request appends /mdm/api/v1/cms itself, so this
  // holds the origin only.
  // Also a getter for the same UAT-toggle reason as keycloak.url above.
  get cmsApiBaseUrl(): string {
    return CMS_UAT_MODE ? CMS_UAT_API_BASE_URL : w.cmsApiBaseUrl || w.apiBaseUrl || 'https://mdm.interloop.com.pk';
  },
};


// PREVIOUS - before docker-entrypoint.js was added to dynamically generate env.js at container startup
// export const environment = {
//     authEnabled: true,
//   production: false,
//   keycloak: {
//     url: 'http://10.111.0.108:9090',
//     realm: 'mdm',
//     clientId: 'mdm-web',
//   },
//   apiBaseUrl: 'http://10.111.0.108:8081',
// };
