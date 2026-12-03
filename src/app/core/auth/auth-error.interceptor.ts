import { HttpContext, HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from './auth';

/**
 * What the Core API's 401 / 403 answers mean for the user.
 *
 *  401  The token was refused -- expired while the tab slept, or revoked.
 *       The token is renewed once and the call retried, invisibly. Only if
 *       the session cannot be renewed is the user sent back to sign in; a
 *       401 that survives a fresh token is NOT a reason to sign out (it
 *       would loop: sign in, 401, sign in...), so it is reported instead.
 *  403  Signed in, but the roles don't allow this. Reported in plain words
 *       by rewriting the error body every caller already reads
 *       (`error.message` / `error.error.detail`) -- no banner is raised
 *       here, because many calls (list loads, background lookups) fail
 *       quietly by design and a popup for each would read as a fault.
 *
 * Core API only: the CMS service is left exactly as it was (it words its own
 * errors, see cms-error.ts).
 */
const RETRIED = new HttpContextToken<boolean>(() => false);
const CMS_PATH = '/mdm/api/v1/cms';

export const NO_PERMISSION_TEXT =
  "You don't have permission to do this. Ask an administrator to give your account the required role.";
const NOT_AUTHORISED_TEXT = "Your account isn't authorised for this. Sign out and back in; if it continues, ask an administrator.";
const SESSION_EXPIRED_TEXT = 'Your session has expired. Please sign in again.';

// Gateway / Spring defaults that say nothing a person can act on.
const GENERIC_REASON = /^\s*(access denied|forbidden|unauthori[sz]ed|full authentication is required.*)\.?\s*$/i;

function isCoreApi(url: string): boolean {
  const lower = url.toLowerCase();
  return lower.startsWith(environment.apiBaseUrl.toLowerCase()) && !lower.includes(CMS_PATH);
}

/**
 * The same error with a readable message. A reason the server actually gave
 * ("You cannot approve your own request") is kept; only empty or generic
 * wording is replaced. The body keeps its shape ({message, error: {detail}})
 * so every existing reader of it finds the text where it already looks --
 * including bodies that were empty or a bare string, which several callers
 * used to skip and fall back to "Http failure response for URL...".
 */
export function withReadableMessage(err: HttpErrorResponse, text: string): HttpErrorResponse {
  const raw = err.error;
  const body: Record<string, unknown> =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};

  const message = typeof body['message'] === 'string' ? body['message'].trim() : '';
  const nested =
    body['error'] && typeof body['error'] === 'object' ? { ...(body['error'] as Record<string, unknown>) } : null;
  const detail = typeof nested?.['detail'] === 'string' ? (nested['detail'] as string).trim() : '';

  const serverGaveReason =
    (message && !GENERIC_REASON.test(message)) || (detail && !GENERIC_REASON.test(detail));
  if (serverGaveReason) return err;

  body['message'] = text;
  if (nested) {
    nested['detail'] = text;
    body['error'] = nested;
  }
  return new HttpErrorResponse({
    error: body,
    headers: err.headers,
    status: err.status,
    statusText: err.statusText,
    url: err.url ?? undefined,
  });
}

function readable(e: unknown): unknown {
  if (!(e instanceof HttpErrorResponse)) return e;
  if (e.status === 403) return withReadableMessage(e, NO_PERMISSION_TEXT);
  if (e.status === 401) return withReadableMessage(e, NOT_AUTHORISED_TEXT);
  return e;
}

let redirecting = false;

export const authErrorInterceptor: HttpInterceptorFn = (req, next) => {
  if (!environment.authEnabled || !isCoreApi(req.url)) return next(req);

  const auth = inject(AuthService);
  const router = inject(Router);

  return next(req).pipe(
    catchError((err: unknown) => {
      if (!(err instanceof HttpErrorResponse) || err.status !== 401 || req.context.get(RETRIED)) {
        return throwError(() => readable(err));
      }

      // 401: renew the token once and try again.
      return from(auth.refreshNow()).pipe(
        switchMap((renewed) => {
          if (!renewed) {
            // The session itself is gone. Back to sign-in, remembering where
            // the user was -- once, however many calls failed together.
            if (!redirecting && !router.url.startsWith('/login')) {
              redirecting = true;
              void router
                .navigate(['/login'], { queryParams: { redirect: router.url } })
                .finally(() => (redirecting = false));
            }
            return throwError(() => withReadableMessage(err, SESSION_EXPIRED_TEXT));
          }
          // The token interceptor (inner) attaches the new token.
          const retry = req.clone({ context: new HttpContext().set(RETRIED, true) });
          return next(retry).pipe(catchError((e: unknown) => throwError(() => readable(e))));
        }),
      );
    }),
  );
};
