// Reads runtime config from window.__env (set by assets/env.js, which
// docker-entrypoint.sh regenerates from real environment variables at
// container startup — see Dockerfile). Falls back to these hardcoded
// values only if window.__env wasn't loaded (shouldn't happen outside a
// broken deploy, since assets/env.js is always shipped in dist/).
declare global {
  interface Window {
    __env?: {
      apiBaseUrl?: string;
      keycloakUrl?: string;
      keycloakRealm?: string;
      keycloakClientId?: string;
      authEnabled?: string | boolean;
      similarityApiBaseUrl?: string;
    };
  }
}

const w = typeof window !== 'undefined' ? (window.__env ?? {}) : {};

export const environment = {
  production: true,
  authEnabled: w.authEnabled != null ? String(w.authEnabled) === 'true' : true,
  keycloak: {
    url: w.keycloakUrl || 'https://keycloak-up.octans.ai/',
    realm: w.keycloakRealm || 'mdm',
    clientId: w.keycloakClientId || 'mdm-web',
  },
  apiBaseUrl: w.apiBaseUrl || 'http://10.111.0.100:27598',
  // Separate AI similarity-check service — different host/port from the
  // main API, not yet confirmed to be behind the same gateway. Adjust here
  // once that's settled; nothing else in the app needs to change.
  similarityApiBaseUrl: w.similarityApiBaseUrl || 'http://10.111.0.108:26301',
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