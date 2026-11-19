/**
 * CMS UAT switch — a code-level flag, not a runtime/UI toggle. Flip
 * `CMS_UAT_MODE` to `true` and rebuild/redeploy to point the CMS module's
 * Keycloak login and API calls at the UAT stack; flip it back to `false`
 * (the default) to use whatever this deploy's env.js/environment files
 * already configure as "production".
 *
 * Read by `environment.keycloak.url`, `environment.apiBaseUrl` and
 * `environment.cmsApiBaseUrl` in src/environments/*.ts — those are the only
 * endpoints this affects. similarityApiBaseUrl is untouched.
 */
export const CMS_UAT_MODE = false;

// Proper domain + the same /kc proxy path production uses — NOT a raw
// IP:port. A raw http://10.111.0.108:... call from this https:// page gets
// blocked as mixed content (confirmed in testing), and is also a direct
// cross-origin hit on Keycloak's /token endpoint, which auth.ts already
// notes doesn't reliably support CORS. Routing through
// uat-mdm.interloop.com.pk's own /kc keeps the browser-facing call
// same-origin; nginx on that deployment does the actual proxying
// server-side (no CORS/mixed-content concern there), the same way
// mdm.interloop.com.pk's /kc forwards to production's Keycloak.
//
// That deployment's real upstream — i.e. its own KEYCLOAK_URL env var,
// analogous to deploy.env's KEYCLOAK_URL for production — is
// http://10.111.0.108:8081. This constant does NOT encode that port: it
// only needs to be correct in that deployment's own nginx/env config
// (docker-entrypoint.sh's KEYCLOAK_URL), never in browser-facing code.
export const CMS_UAT_KEYCLOAK_URL = 'https://uat-mdm.interloop.com.pk/kc';
export const CMS_UAT_API_BASE_URL = 'https://uat-mdm.interloop.com.pk';
