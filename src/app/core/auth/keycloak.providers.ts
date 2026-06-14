import {
  AutoRefreshTokenService,
  UserActivityService,
  provideKeycloak,
  withAutoRefreshToken,
} from 'keycloak-angular';
import { environment } from '../../../environments/environment';

export const provideMdmKeycloak = () =>
  provideKeycloak({
    config: {
      url: environment.keycloak.url,
      realm: environment.keycloak.realm,
      clientId: environment.keycloak.clientId,
    },
    initOptions: {
      onLoad: 'login-required',
      pkceMethod: 'S256',
      checkLoginIframe: false,
    },
    features: [
      withAutoRefreshToken({ onInactivityTimeout: 'logout', sessionTimeout: 600_000 }),
    ],
    providers: [AutoRefreshTokenService, UserActivityService],
  });