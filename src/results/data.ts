// Results and notifications: cached lists, counts, and safe in-app links.
import { useMemo } from 'react';
import type { Notice, ResultReport } from '../contract/contract';
import { api } from '../api/client';
import { features } from '../lib/features';
import { peek, setData, useResource } from '../data/store';

export interface ResultsList { results: ResultReport[]; unread: number; unacknowledgedCritical: number }
export interface NoticesList { items: Notice[]; unread: number; hasMore: boolean }

export function useResults() {
  return useResource<ResultsList>(features.resultsApi ? 'results' : null, async (signal) => {
    const r = await api('GET /results', { query: { filter: 'all' }, signal });
    const results = Array.isArray(r.results) ? r.results.slice().sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt)) : [];
    return { results, unread: Number(r.unread) || 0, unacknowledgedCritical: Number(r.unacknowledgedCritical) || 0 };
  }, 20_000);
}

export function useNotices() {
  return useResource<NoticesList>(features.resultsApi ? 'notices' : null, async (signal) => {
    const r = await api('GET /notifications', { signal });
    return { items: Array.isArray(r.items) ? r.items : [], unread: Number(r.unread) || 0, hasMore: Boolean(r.hasMore) };
  }, 20_000);
}

/** Critical results not yet acknowledged, oldest first (the longest waiting comes first). */
export function pendingCritical(list: ResultReport[] | undefined): ResultReport[] {
  return (list ?? []).filter((r) => r.critical && !r.acknowledgedAt).sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
}

export function usePendingCritical() {
  const res = useResults();
  return useMemo(() => pendingCritical(res.data?.results), [res.data]);
}

/** Replace one result in the cached list after an action, and recount. */
export function upsertResult(r: ResultReport): void {
  const cur = peek<ResultsList>('results');
  if (!cur) return;
  const results = cur.results.map((x) => (x.id === r.id ? { ...x, ...r } : x));
  setData<ResultsList>('results', {
    results,
    unread: results.filter((x) => !x.reviewedAt).length,
    unacknowledgedCritical: pendingCritical(results).length,
  });
}

export function markNoticesRead(ids: string[] | 'all'): void {
  const cur = peek<NoticesList>('notices');
  if (cur) {
    const items = cur.items.map((n) => (ids === 'all' || ids.includes(n.id) ? { ...n, read: true } : n));
    setData<NoticesList>('notices', { ...cur, items, unread: items.filter((n) => !n.read).length });
  }
  void api('POST /notifications/read', { body: { ids } }).catch(() => {});
}

/**
 * Links in notifications come from the server; follow only known in-app paths, so a
 * notification can never send the doctor to another site or an unexpected page.
 */
const SAFE_PATH = /^\/(results|referrals|payments|appointments|profile|patients|notifications)(\/[A-Za-z0-9_-]{1,64}){0,2}$/;
export function safeNoticePath(p: string | undefined | null): string | null {
  if (!p || typeof p !== 'string') return null;
  return SAFE_PATH.test(p) ? p : null;
}
