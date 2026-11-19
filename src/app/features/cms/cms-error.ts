import { HttpErrorResponse } from '@angular/common/http';

/**
 * Turns a failed CMS call into something worth showing a user.
 *
 * The CMS service answers with a plain body rather than the core
 * ApiResponse envelope, and every one of its failures carries the reason
 * under `detail` — so that is read first, with `message`/`error` kept as
 * fallbacks for the layers (gateway, Spring's own error page) that word it
 * differently. A status-only message is the last resort, never the first.
 */
export function cmsErrorMessage(err: unknown, fallbackByStatus?: (status: number) => string | null): string {
  if (!(err instanceof HttpErrorResponse)) {
    return err instanceof Error && err.message ? err.message : 'Something went wrong.';
  }

  const body = err.error as unknown;
  if (typeof body === 'string' && body.trim()) return body.trim();

  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>;
    // `error` is a string on some responses and a nested object on others
    // (e.g. { status, code, message, error: { detail, errorCode, ... } }).
    // The nested `detail` is the real, specific reason ("All Denim or
    // Apparel organizations must be interfaced with Oracle system first")
    // — `message` at the top level is usually just a generic restatement
    // of the HTTP status ("Operation cannot be completed"), so it must
    // lose to detail whenever both are present, not just when top-level
    // `detail` is absent.
    const nested = typeof b['error'] === 'object' && b['error'] ? (b['error'] as Record<string, unknown>) : null;
    const candidates = [nested?.['detail'], b['detail'], b['message'], nested?.['message'], b['error']];
    for (const c of candidates) {
      if (typeof c === 'string' && c.trim()) return c.trim();
    }
  }

  const byStatus = fallbackByStatus?.(err.status);
  if (byStatus) return byStatus;
  if (err.status === 0) return 'The service could not be reached.';
  return err.message || `Request failed (${err.status}).`;
}
