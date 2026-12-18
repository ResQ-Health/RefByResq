import { describe, expect, it, vi } from 'vitest';
import { makeTransport } from './client';
import { describeProblem, safeServerMessage, TimeoutError } from './errors';
import { ApiFailure, createApi } from '../contract/contract';

const ok = () => new Response('{"success":true}', { status: 200 });

describe('transport', () => {
  it('retries GET on network errors and 503, never POST', async () => {
    const inner = vi.fn()
      .mockRejectedValueOnce(new TypeError('fail'))
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(ok());
    const t = makeTransport(inner, { baseDelayMs: 1 });
    expect((await t('/x')).status).toBe(200);
    expect(inner).toHaveBeenCalledTimes(3);

    const post = vi.fn().mockRejectedValue(new TypeError('fail'));
    await expect(makeTransport(post, { baseDelayMs: 1 })('/x', { method: 'POST' })).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('times out with a TimeoutError and never sends cookies or caches', async () => {
    const inner = vi.fn((_: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_r, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    const t = makeTransport(inner as typeof fetch, { timeoutMs: 20, getRetries: 0 });
    await expect(t('/slow')).rejects.toBeInstanceOf(TimeoutError);
    const init = inner.mock.calls[0]?.[1];
    expect(init?.credentials).toBe('omit');
    expect(init?.cache).toBe('no-store');
  });

  it('stops quietly when the caller cancels', async () => {
    const inner = vi.fn((_: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_r, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    const c = new AbortController();
    const p = makeTransport(inner as typeof fetch, { baseDelayMs: 1 })('/x', { signal: c.signal });
    c.abort();
    await expect(p).rejects.toThrow();
    expect(inner).toHaveBeenCalledTimes(1);
  });
});

describe('typed client', () => {
  it('signals 401 only when a token was sent, and keeps server error codes', async () => {
    const onUnauthorized = vi.fn();
    const api = createApi({ getToken: () => 'tok', onUnauthorized, fetchImpl: async () => new Response('{"success":false,"message":"x"}', { status: 401 }) });
    await expect(api('GET /auth/me')).rejects.toBeInstanceOf(ApiFailure);
    expect(onUnauthorized).toHaveBeenCalledOnce();

    const api2 = createApi({ getToken: () => null, fetchImpl: async () => new Response('{"success":false,"error":"locked","until":5,"message":"m"}', { status: 429 }) });
    const err = await api2('POST /auth/phone-otp/verify', { body: { phoneNumber: '1', code: '2' } }).catch((e: unknown) => e);
    expect((err as ApiFailure).code).toBe('locked');
    expect(describeProblem(err).until).toBe(5);
  });

  it('treats a 200 with success:false as a failure', async () => {
    const api = createApi({ getToken: () => null, fetchImpl: async () => new Response('{"success":false,"message":"nope"}', { status: 200 }) });
    await expect(api('GET /clinical/catalog')).rejects.toBeInstanceOf(ApiFailure);
  });

  it('passes timeouts through instead of calling them offline', async () => {
    const api = createApi({ getToken: () => null, fetchImpl: async () => { throw new TimeoutError(); } });
    const err = await api('GET /clinical/catalog').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TimeoutError);
    expect(describeProblem(err).title).toMatch(/too long/);
  });
});

describe('error wording', () => {
  it('hides technical server text', () => {
    expect(safeServerMessage('MongoServerError: E11000 duplicate key')).toBe('Some details were not accepted.');
    expect(safeServerMessage('<script>alert(1)</script>')).toBe('Some details were not accepted.');
    expect(safeServerMessage('That email address is already registered to another account.')).toMatch(/already registered/);
  });
  it('never echoes 500 messages', () => {
    const v = describeProblem(new ApiFailure(500, { success: false, message: 'TypeError: cannot read x of undefined at foo.js:1' }));
    expect(v.detail).not.toMatch(/TypeError/);
    expect(v.retryable).toBe(true);
  });
});
