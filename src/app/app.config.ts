import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG,
  IncludeBearerTokenCondition,
  createInterceptorCondition,
  includeBearerTokenInterceptor,
} from 'keycloak-angular';
import { routes } from './app.routes';
import { provideMdmKeycloak } from './core/auth/keycloak.providers';
import { tempTokenInterceptor } from './core/auth/temp-token.interceptor';
import { environment } from '../environments/environment';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const apiCondition = createInterceptorCondition<IncludeBearerTokenCondition>({
  urlPattern: new RegExp(`^${escape(environment.apiBaseUrl)}(/.*)?$`, 'i'),
  bearerPrefix: 'Bearer',
});

const authProviders = environment.authEnabled
  ? [
      provideMdmKeycloak(),
      { provide: INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG, useValue: [apiCondition] },
      provideHttpClient(withInterceptors([includeBearerTokenInterceptor])),
    ]
  : [provideHttpClient(withInterceptors([tempTokenInterceptor]))];

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    ...authProviders,
    provideRouter(routes),
  ],
};