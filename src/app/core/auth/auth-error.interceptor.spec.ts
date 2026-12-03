import { HttpClient, HttpErrorResponse, HttpInterceptorFn, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import { AuthService } from './auth';
import { NO_PERMISSION_TEXT, authErrorInterceptor } from './auth-error.interceptor';

const CORE = `${environment.apiBaseUrl}/mdm/api/v1/core/lovs`;
const CMS = `${environment.apiBaseUrl}/mdm/api/v1/cms/items`;

// Stands in for the real token interceptor: stamps whichever token is current.
let currentToken = 'old';
const stampToken: HttpInterceptorFn = (req, next) =>
  next(req.clone({ setHeaders: { Authorization: `Bearer ${currentToken}` } }));

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('authErrorInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let refreshNow: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.fn>;

  function setup(renewed: boolean) {
    currentToken = 'old';
    refreshNow = vi.fn(async () => {
      if (renewed) currentToken = 'new';
      return renewed;
    });
    navigate = vi.fn().mockResolvedValue(true);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authErrorInterceptor, stampToken])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { refreshNow } },
        { provide: Router, useValue: { url: '/inventory', navigate } },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  }

  const call = (url: string) => {
    const out: { value?: unknown; error?: HttpErrorResponse } = {};
    http.get(url).subscribe({ next: (v) => (out.value = v), error: (e) => (out.error = e) });
    return out;
  };

  afterEach(() => backend.verify());

  it('403 with an empty body becomes a readable message and keeps its status', () => {
    setup(true);
    const out = call(CORE);
    backend.expectOne(CORE).flush(null, { status: 403, statusText: 'Forbidden' });
    expect(out.error?.status).toBe(403);
    expect(out.error?.error.message).toBe(NO_PERMISSION_TEXT);
  });

  it('403 with Spring\'s generic wording is replaced, including the nested detail', () => {
    setup(true);
    const out = call(CORE);
    backend
      .expectOne(CORE)
      .flush({ status: 'ERROR', message: 'Access Denied', error: { errorCode: 'FORBIDDEN', detail: 'Forbidden' } }, { status: 403, statusText: 'Forbidden' });
    expect(out.error?.error.message).toBe(NO_PERMISSION_TEXT);
    expect(out.error?.error.error.detail).toBe(NO_PERMISSION_TEXT);
    expect(out.error?.error.error.errorCode).toBe('FORBIDDEN'); // rest of the body untouched
  });

  it('403 carrying a real reason from the server is left alone', () => {
    setup(true);
    const out = call(CORE);
    const body = { message: 'You cannot approve your own request', error: { detail: 'Self-approval is not allowed' } };
    backend.expectOne(CORE).flush(body, { status: 403, statusText: 'Forbidden' });
    expect(out.error?.error).toEqual(body);
  });

  it('401 renews the token once and retries with it — the caller just gets the data', async () => {
    setup(true);
    const out = call(CORE);
    backend.expectOne(CORE).flush(null, { status: 401, statusText: 'Unauthorized' });
    await tick();
    const retry = backend.expectOne(CORE);
    expect(retry.request.headers.get('Authorization')).toBe('Bearer new');
    retry.flush({ ok: true });
    expect(out.value).toEqual({ ok: true });
    expect(out.error).toBeUndefined();
    expect(refreshNow).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('401 when the session cannot be renewed sends the user to sign in, once', async () => {
    setup(false);
    const a = call(CORE);
    const b = call(CORE);
    for (const r of backend.match(CORE)) r.flush(null, { status: 401, statusText: 'Unauthorized' });
    await tick();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(['/login'], { queryParams: { redirect: '/inventory' } });
    expect(a.error?.error.message).toMatch(/session has expired/i);
    expect(b.error?.error.message).toMatch(/session has expired/i);
  });

  it('a 401 that survives a fresh token is reported, not a reason to sign out (no loop)', async () => {
    setup(true);
    const out = call(CORE);
    backend.expectOne(CORE).flush(null, { status: 401, statusText: 'Unauthorized' });
    await tick();
    backend.expectOne(CORE).flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(refreshNow).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    expect(out.error?.status).toBe(401);
    expect(out.error?.error.message).toMatch(/isn't authorised/i);
  });

  it('a 403 on the retried call is also made readable', async () => {
    setup(true);
    const out = call(CORE);
    backend.expectOne(CORE).flush(null, { status: 401, statusText: 'Unauthorized' });
    await tick();
    backend.expectOne(CORE).flush(null, { status: 403, statusText: 'Forbidden' });
    expect(out.error?.error.message).toBe(NO_PERMISSION_TEXT);
  });

  it('other failures pass through untouched', () => {
    setup(true);
    const out = call(CORE);
    backend.expectOne(CORE).flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });
    expect(out.error?.status).toBe(500);
    expect(out.error?.error).toEqual({ message: 'boom' });
    expect(refreshNow).not.toHaveBeenCalled();
  });

  it('CMS and non-API calls are never touched', () => {
    setup(true);
    const cms = call(CMS);
    backend.expectOne(CMS).flush(null, { status: 403, statusText: 'Forbidden' });
    expect(cms.error?.error).toBeNull();

    const other = call('http://example.test/x');
    backend.expectOne('http://example.test/x').flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(other.error?.status).toBe(401);
    expect(refreshNow).not.toHaveBeenCalled();
  });
});
