import { describe, expect, it } from 'vitest';
import { pendingCritical, safeNoticePath } from './data';
import type { ResultReport } from '../contract/contract';

const r = (id: string, p: Partial<ResultReport>) => ({ id, referralId: 'R', patientName: 'X', scanLabel: 'CT', facilityName: 'C', status: 'final', receivedAt: '2026-12-15T10:00:00Z', impression: '', critical: false, ...p }) as ResultReport;

describe('urgent results', () => {
  it('lists only unacknowledged critical ones, longest waiting first', () => {
    const out = pendingCritical([
      r('a', { critical: true, receivedAt: '2026-12-15T11:00:00Z' }),
      r('b', { critical: true, receivedAt: '2026-12-15T09:00:00Z' }),
      r('c', { critical: true, acknowledgedAt: '2026-12-15T12:00:00Z' }),
      r('d', {}),
    ]);
    expect(out.map((x) => x.id)).toEqual(['b', 'a']);
  });
});

describe('notification links', () => {
  it('follows only known in-app paths', () => {
    expect(safeNoticePath('/results/res_1')).toBe('/results/res_1');
    expect(safeNoticePath('/referrals/REF-EX-0001')).toBe('/referrals/REF-EX-0001');
    expect(safeNoticePath('https://evil.example')).toBeNull();
    expect(safeNoticePath('//evil.example/x')).toBeNull();
    expect(safeNoticePath('/results/../../x')).toBeNull();
    expect(safeNoticePath('/settings')).toBeNull();
    expect(safeNoticePath('javascript:alert(1)')).toBeNull();
  });
});
