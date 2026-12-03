import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { routes } from './app.routes';
import { authTokenInterceptor } from './core/auth/auth-token.interceptor';
import { authErrorInterceptor } from './core/auth/auth-error.interceptor';
import { tempTokenInterceptor } from './core/auth/temp-token.interceptor';
import { environment } from '../environments/environment';

// NOTE: this used to use keycloak-angular's provideMdmKeycloak() for the
// standard browser-redirect + PKCE login flow (still intact and unused in
// keycloak.providers.ts). Switched to a direct username/password (ROPC)
// login via AuthService because PKCE requires crypto.subtle, which browsers
// only expose on HTTPS/localhost — this app is currently served over plain
// HTTP from a raw IP. Revert to provideMdmKeycloak() once that's fixed;
// it's the more standard, more secure flow (SSO, no app-handled passwords).
const authProviders = environment.authEnabled
  // Order matters: the error interceptor wraps the token one, so a retried
  // call goes back through it and picks up the renewed token.
  ? [provideHttpClient(withInterceptors([authErrorInterceptor, authTokenInterceptor]))]
  : [provideHttpClient(withInterceptors([tempTokenInterceptor]))];

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    ...authProviders,
    provideRouter(routes),
  ],
};