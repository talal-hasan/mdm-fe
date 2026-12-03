// Local dev server pointed at the PRODUCTION stack: `npm run start:prod`.
// Mirrors environment.development.ts, but with prod's API gateway; Keycloak
// is the :9091 instance via proxy.conf.prod.json (browser still calls /kc).
// Keep this pair in step with deploy.prod.env — a prod API only accepts
// tokens from the prod Keycloak.
const PROD_API = 'http://10.111.0.100:27599';

export const environment = {
  authEnabled: true,
  production: false,
  keycloak: {
    url: '/kc',
    realm: 'mdm',
    clientId: 'mdm-web',
  },
  apiBaseUrl: PROD_API,
  similarityApiBaseUrl: 'http://10.111.0.108:26301',
  // CMS sits behind the same gateway as everything else in prod.
  cmsApiBaseUrl: PROD_API,
};
