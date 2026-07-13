export const environment = {
  authEnabled: true,
  production: false,
  keycloak: {
    url: 'https://keycloak-up.octans.ai/',
    realm: 'mdm',
    clientId: 'mdm-web',
  },
  apiBaseUrl: 'http://10.111.0.100:27598',
  similarityApiBaseUrl: 'http://10.111.0.108:26301',
};
