// Referral drafts. Saved on this device at once (works offline) and, when the backend
// has /drafts, copied to the server so they follow the doctor to another device.
// Device copies are cleared on sign-out with the rest of the patient data.
import { useEffect, useSyncExternalStore } from 'react';
import { api } from '../api/client';
import { features } from '../lib/features';
import { readJson, write, remove as removeKey } from '../lib/storage';
import { draftTitle, fromLegacy, type CentreChoice, type ReferDraft } from './model';

const MAX_DRAFTS = 30;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // drafts older than 30 days are dropped

let owner = '';
let list: ReferDraft[] = [];
let serverLoaded = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());
const keyFor = (email: string) => `rbr_draft_${email.toLowerCase().trim()}`;
const legacyKey = (email: string) => `resq_referral_drafts_${email.toLowerCase().trim()}`;

function persist() {
  if (!owner) return;
  if (list.length) write(keyFor(owner), JSON.stringify(list));
  else removeKey(keyFor(owner));
}

/**
 * Drafts saved before Dec 17 held several scans (`scans[]`) and a centre per scan. Now a referral is one scan type
 * with several body parts at one centre: keep the first scan type and every body part asked for with it, and the
 * first scan's centre only if it was the only scan.
 */
function upgrade(d: unknown): ReferDraft | null {
  if (!d || typeof d !== 'object') return null;
  const x = d as Record<string, unknown> & { scans?: { scanType?: string; bodyPart?: string; contrastOption?: string; key?: string }[]; booking?: { mode?: string; choice?: unknown; choices?: unknown } };
  if (x.v === 4) return x as unknown as ReferDraft;
  if (x.v !== 3 || !Array.isArray(x.scans)) return null;
  const first = x.scans.find((s) => s?.scanType) ?? x.scans[0] ?? {};
  const same = x.scans.filter((s) => s?.scanType === first.scanType);
  const { scans: _old, ...rest } = x;
  void _old;
  return {
    ...(rest as unknown as ReferDraft),
    v: 4,
    scan: {
      scanType: first.scanType ?? '',
      bodyParts: [...new Set(same.map((s) => s.bodyPart ?? '').filter(Boolean))],
      contrastOption: (['With Contrast', 'Without Contrast'].includes(String(first.contrastOption)) ? first.contrastOption : 'Not Specified') as ReferDraft['scan']['contrastOption'],
    },
    booking: x.booking?.mode === 'now' && x.scans.length === 1 ? { mode: 'now', choice: (x.booking.choice ?? null) as CentreChoice | null } : { mode: 'patient', choice: null },
  };
}

function valid(d: unknown): d is ReferDraft {
  return Boolean(d && typeof d === 'object' && (d as ReferDraft).v === 4 && typeof (d as ReferDraft).id === 'string' && (d as ReferDraft).patient && (d as ReferDraft).scan);
}

/** Load this doctor's drafts. Called when the session user is known. */
export function useDraftOwner(email: string | undefined) {
  useEffect(() => {
    const e = (email ?? '').toLowerCase().trim();
    if (e === owner) return;
    owner = e;
    serverLoaded = false;
    const now = Date.now();
    const stored = e ? readJson<unknown[]>(keyFor(e)) : null;
    list = (Array.isArray(stored) ? stored.map(upgrade).filter(valid) : []).filter((d) => now - d.updatedAt < MAX_AGE_MS);
    // Drafts from the old app move over once, then the old key is removed.
    const legacy = e ? readJson<{ id: string; savedAt?: string; formData?: Record<string, string> }[]>(legacyKey(e)) : null;
    if (Array.isArray(legacy) && legacy.length) {
      for (const old of legacy) if (old && typeof old === 'object' && old.formData) list.push(fromLegacy(old));
      removeKey(legacyKey(e));
    }
    persist();
    emit();
  }, [email]);
}

export function useDrafts(): ReferDraft[] {
  useSyncExternalStore((l) => (subs.add(l), () => subs.delete(l)), () => list);
  useEffect(() => {
    if (!features.phase3Api || serverLoaded || !owner) return;
    serverLoaded = true;
    const ctl = new AbortController();
    api('GET /drafts', { signal: ctl.signal })
      .then((res) => {
        let changed = false;
        for (const s of res.drafts) {
          const d = upgrade(s.data);
          if (!valid(d)) continue;
          const mine = list.find((x) => x.id === d.id);
          if (!mine) { list = [...list, d]; changed = true; }
          else if (d.updatedAt > mine.updatedAt) { list = list.map((x) => (x.id === d.id ? d : x)); changed = true; }
        }
        if (changed) { persist(); emit(); }
      })
      .catch(() => { serverLoaded = false; });
    return () => ctl.abort();
  }, []);
  return list;
}

export function getDraft(id: string): ReferDraft | undefined {
  return list.find((d) => d.id === id);
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Save now on the device; copy to the server a moment later (one request per pause in typing). */
export function saveDraft(d: ReferDraft): void {
  const next = { ...d, updatedAt: Date.now() };
  list = [next, ...list.filter((x) => x.id !== d.id)].slice(0, MAX_DRAFTS);
  persist();
  emit();
  if (!features.phase3Api) return;
  clearTimeout(timers.get(d.id));
  timers.set(d.id, setTimeout(() => {
    timers.delete(d.id);
    const latest = getDraft(d.id);
    if (!latest) return;
    void api('PUT /drafts/:id', { params: { id: d.id }, body: { title: draftTitle(latest).title, data: latest as unknown as Record<string, unknown> } }).catch(() => {});
  }, 1500));
}

export function deleteDraft(id: string): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  list = list.filter((d) => d.id !== id);
  persist();
  emit();
  if (features.phase3Api) void api('DELETE /drafts/:id', { params: { id } }).catch(() => {});
}

/** Does this draft hold anything worth keeping? */
export function hasContent(d: ReferDraft): boolean {
  return Boolean(d.patient.name.trim() || d.patient.phone.trim() || Boolean(d.scan.scanType) || d.clinical.indication.trim());
}
