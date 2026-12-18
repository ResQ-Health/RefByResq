import { createApi, ApiFailure, type EndpointKey } from '../contract/contract';
import { env } from '../lib/env';
import { LEGACY_KEYS, read } from '../lib/storage';
import { ShapeError, TimeoutError } from './errors';

type Fetch = typeof fetch;

export interface TransportOptions {
  timeoutMs?: number;
  /** Retries for safe (GET) requests only; POST, PUT and DELETE are never retried automatically. */
  getRetries?: number;
  baseDelayMs?: number;
}

const RETRYABLE_STATUS = new Set([502, 503, 504]);

/**
 * Wraps fetch with:
 *  - a timeout (default 20 s) that still honours the caller's own AbortSignal
 *  - retries with backoff for GET only, on network errors and 502/503/504
 *  - credentials: 'omit' (auth is the Bearer token; no cookies are sent cross-site)
 *  - cache: 'no-store' so browsers and proxies never keep patient data
 */
export function makeTransport(inner: Fetch, opts: TransportOptions = {}): Fetch {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const retries = opts.getRetries ?? 2;
  const baseDelay = opts.baseDelayMs ?? 400;

  return async function transport(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const method = (init.method ?? 'GET').toUpperCase();
    const attempts = method === 'GET' ? retries + 1 : 1;
    let lastError: unknown;

    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) await sleep(baseDelay * 2 ** (attempt - 1) + Math.random() * 150);
      const controller = new AbortController();
      const outer = init.signal;
      if (outer?.aborted) throw outer.reason ?? new DOMException('Aborted', 'AbortError');
      const onOuterAbort = () => controller.abort(outer?.reason);
      outer?.addEventListener('abort', onOuterAbort, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);

      try {
        const res = await inner(input, { ...init, signal: controller.signal, credentials: 'omit', cache: 'no-store' });
        if (method === 'GET' && RETRYABLE_STATUS.has(res.status) && attempt < attempts - 1) {
          lastError = res;
          continue;
        }
        return res;
      } catch (err) {
        if (outer?.aborted) throw err; // the caller cancelled: stop quietly
        lastError = timedOut ? new TimeoutError() : err;
        if (timedOut && method !== 'GET') throw lastError;
      } finally {
        clearTimeout(timer);
        outer?.removeEventListener('abort', onOuterAbort);
      }
    }
    if (lastError instanceof Response) return lastError;
    throw lastError;
  };
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

// ---- the app's single client ----

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();
export function onUnauthorized(fn: UnauthorizedListener): () => void {
  unauthorizedListeners.add(fn);
  return () => unauthorizedListeners.delete(fn);
}

type NetworkListener = (online: boolean) => void;
const networkListeners = new Set<NetworkListener>();
let lastReachable: boolean | null = null;
/** The result of the most recent request, so screens that mount later still know. Null before any request. */
export function lastKnownReachable(): boolean | null {
  return lastReachable;
}
export function onNetworkChange(fn: NetworkListener): () => void {
  networkListeners.add(fn);
  return () => networkListeners.delete(fn);
}
function report(online: boolean) {
  lastReachable = online;
  networkListeners.forEach((fn) => fn(online));
}

let innerFetch: Fetch = (...args) => fetch(...args);
// Written out in full (not via env.ts) so a live build drops the mock code entirely.
if (import.meta.env.VITE_DATA_MODE === 'mock') {
  // Loaded lazily so mock code and data never ship in a live build's main chunk.
  const mockPromise = import('./mock/server').then((m) => m.mockFetch);
  innerFetch = async (...args) => (await mockPromise)(...args);
}

const transport = makeTransport(innerFetch);

/** Reports reachability so the offline banner reacts to real failures, not just navigator.onLine. */
const observedFetch: Fetch = async (input, init) => {
  try {
    const res = await transport(input, init);
    report(true);
    return res;
  } catch (err) {
    if (err instanceof TypeError || err instanceof TimeoutError) report(false);
    throw err;
  }
};

let unauthorizedFired = false;
export function resetUnauthorizedLatch() {
  unauthorizedFired = false;
}

export const api = createApi({
  baseUrl: env.apiBase,
  getToken: () => read(LEGACY_KEYS.token),
  fetchImpl: observedFetch,
  onUnauthorized: () => {
    // Several requests can fail with 401 at once; sign out only once.
    if (unauthorizedFired) return;
    unauthorizedFired = true;
    unauthorizedListeners.forEach((fn) => fn());
  },
});

/**
 * Calls an endpoint and checks the answer's shape. Throws ShapeError if the server sends
 * something the app cannot safely use, instead of letting a screen crash on a missing field.
 */
export async function apiChecked<K extends EndpointKey, T>(
  key: K,
  schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false } },
  args?: Parameters<typeof api<K>>[1],
): Promise<T> {
  const raw = await api(key, args);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ShapeError(key);
  return parsed.data;
}

export { ApiFailure };
