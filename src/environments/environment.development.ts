import { CMS_UAT_API_BASE_URL, CMS_UAT_KEYCLOAK_URL, CMS_UAT_MODE } from '../app/core/config/cms-env-mode';

export const environment = {
  authEnabled: true,
  production: false,
  keycloak: {
    // Routed through ng serve's own dev-server proxy (see proxy.conf.json)
    // instead of the real Keycloak host directly — this makes the token
    // request same-origin from the browser's perspective, sidestepping
    // Keycloak's CORS behavior on /token entirely for local testing.
    // Swap back to the real absolute URL once a production-safe fix
    // (nginx-level proxy, or a confirmed working Keycloak CORS config) is
    // in place for the deployed build.
    //
    // The CMS UAT toggle (core/config/cms-env-mode.ts) bypasses this proxy
    // entirely and hits the UAT Keycloak directly when enabled.
    get url(): string {
      return CMS_UAT_MODE ? CMS_UAT_KEYCLOAK_URL : '/kc';
    },
    realm: 'mdm',
    clientId: 'mdm-web',
  },
  get apiBaseUrl(): string {
    return CMS_UAT_MODE ? CMS_UAT_API_BASE_URL : 'http://10.111.0.100:27598';
  },
  // Same-origin via the dev proxy (/sim in proxy.conf*.json) — the service sends no CORS headers.
  similarityApiBaseUrl: '/sim',
  // Same host as apiBaseUrl — the CMS service is no longer separate.
  get cmsApiBaseUrl(): string {
    return CMS_UAT_MODE ? CMS_UAT_API_BASE_URL : 'https://mdm.interloop.com.pk';
  },
};
