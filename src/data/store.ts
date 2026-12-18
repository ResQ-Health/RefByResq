// A small cache for server data: show what we have at once, refresh in the background
// (on focus, on reconnect, when stale), share one request between screens, and forget
// everything on sign-out so no patient data outlives the session in memory.
import { useCallback, useEffect, useSyncExternalStore } from 'react';

interface Entry<T> {
  data?: T;
  error?: unknown;
  updatedAt: number;
  /** When the last request failed: automatic refreshes wait RETRY_MS after a failure, so an error never turns into a request loop. */
  failedAt?: number;
  inflight?: Promise<void>;
  controller?: AbortController;
}

const RETRY_MS = 15_000;
const entries = new Map<string, Entry<unknown>>();
const coolingDown = (e: Entry<unknown>) => e.failedAt !== undefined && Date.now() - e.failedAt < RETRY_MS;
const listeners = new Set<() => void>();
let version = 0;
const emit = () => {
  version++;
  listeners.forEach((l) => l());
};

export function clearAll(): void {
  entries.forEach((e) => e.controller?.abort());
  entries.clear();
  emit();
}

export function invalidate(prefix: string): void {
  for (const [k, e] of entries) if (k.startsWith(prefix)) e.updatedAt = 0;
  emit();
}

/** Current cached value, if any, without subscribing. */
export function peek<T>(key: string): T | undefined {
  return entries.get(key)?.data as T | undefined;
}

/** Replace cached data after a successful change (for example a profile update). */
export function setData<T>(key: string, data: T): void {
  entries.set(key, { ...(entries.get(key) ?? { updatedAt: 0 }), data, error: undefined, updatedAt: Date.now() });
  emit();
}

function load<T>(key: string, fetcher: (signal: AbortSignal) => Promise<T>): Promise<void> {
  const existing = entries.get(key) as Entry<T> | undefined;
  if (existing?.inflight) return existing.inflight;
  const controller = new AbortController();
  const entry: Entry<T> = existing ?? { updatedAt: 0 };
  entry.controller = controller;
  entry.inflight = fetcher(controller.signal)
    .then((data) => {
      if (entries.get(key) !== entry) return; // cleared meanwhile (sign-out)
      entry.data = data;
      entry.error = undefined;
      entry.failedAt = undefined;
      entry.updatedAt = Date.now();
    })
    .catch((err: unknown) => {
      if (controller.signal.aborted || entries.get(key) !== entry) return;
      entry.error = err;
      entry.failedAt = Date.now();
    })
    .finally(() => {
      entry.inflight = undefined;
      emit();
    });
  entries.set(key, entry as Entry<unknown>);
  emit();
  return entry.inflight;
}

export interface Resource<T> {
  data: T | undefined;
  error: unknown;
  /** No data yet and a request is running. */
  loading: boolean;
  /** Data is shown and a fresh copy is on its way. */
  refreshing: boolean;
  reload: () => Promise<void>;
}

export function useResource<T>(key: string | null, fetcher: (signal: AbortSignal) => Promise<T>, staleMs = 30_000): Resource<T> {
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
  const entry = key ? (entries.get(key) as Entry<T> | undefined) : undefined;

  const reload = useCallback(() => (key ? load(key, fetcher) : Promise.resolve()), [key, fetcher]);

  useEffect(() => {
    if (!key) return;
    const e = entries.get(key);
    if (!e || (!e.inflight && !coolingDown(e) && Date.now() - e.updatedAt > staleMs)) void load(key, fetcher);
    // Coming back to the tab or back online is a fresh chance, even right after a failure.
    const refresh = () => {
      const cur = entries.get(key);
      if (document.visibilityState === 'visible' && cur && !cur.inflight && Date.now() - cur.updatedAt > staleMs) void load(key, fetcher);
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [key, fetcher, staleMs]);

  return {
    data: entry?.data,
    error: entry?.data === undefined ? entry?.error : undefined,
    loading: Boolean(key) && entry?.data === undefined && (Boolean(entry?.inflight) || !entry),
    refreshing: entry?.data !== undefined && Boolean(entry?.inflight),
    reload,
  };
}
