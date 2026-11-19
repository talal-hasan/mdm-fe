// Local-dev fallback only. In Docker, docker-entrypoint.sh overwrites this
// file at container startup with real values from environment variables —
// this build-time copy is never shipped as the "real" config in prod.
window.__env = {
  apiBaseUrl: 'http://10.111.0.100:27598',
  keycloakUrl: 'http://10.111.0.100:9090',
  keycloakRealm: 'mdm',
  keycloakClientId: 'mdm-web',
  authEnabled: 'true',
  similarityApiBaseUrl: 'http://10.111.0.108:26301',
  cmsApiBaseUrl: 'https://mdm.interloop.com.pk',
};
// apiBaseUrl: 'http://10.111.0.100:27598',
