import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { AuthService } from './auth';
import { environment } from '../../../environments/environment';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const API_PATTERN = new RegExp(`^${escape(environment.apiBaseUrl)}(/.*)?$`, 'i');

/** Attaches the current AuthService token to requests aimed at our own
 *  API — mirrors the old includeBearerTokenInterceptor's URL-matching
 *  behavior, just reading the token from our own ROPC-based AuthService
 *  instead of keycloak-js. */
export const authTokenInterceptor: HttpInterceptorFn = (req, next) => {
  if (!API_PATTERN.test(req.url)) return next(req);

  const token = inject(AuthService).getToken();
  if (!token) return next(req);

  return next(req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }));
};