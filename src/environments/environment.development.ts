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
    url: '/kc',
    realm: 'mdm',
    clientId: 'mdm-web',
  },
  apiBaseUrl: 'http://10.111.0.100:27598',
  similarityApiBaseUrl: 'http://10.111.0.108:26301',
};