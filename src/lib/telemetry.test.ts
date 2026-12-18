import { describe, expect, it } from 'vitest';
import { routeOf, scrub } from './telemetry';

describe('monitoring never carries patient data', () => {
  it('strips emails, phone numbers, referral ids, tokens and query values', () => {
    const out = scrub('Failed for ada.obi@example.com on +234 803 000 0014, REF-20261215-00012, res_femi, eyJhbGc.eyJzdWIi.sig, /x?referralId=REF-1&email=a@b.co');
    expect(out).not.toMatch(/ada\.obi|803|REF-2026|res_femi|eyJ|a@b\.co/);
    expect(out).toContain('[email]');
    expect(out).toContain('[number]');
  });
  it('replaces ids in routes', () => {
    expect(routeOf('/referrals/REF-EX-0004/print')).toBe('/referrals/:id/print');
    expect(routeOf('/results/res_femi')).toBe('/results/:id');
    expect(routeOf('/refer/abc123/patient')).toBe('/refer/:id/:step');
    expect(routeOf('/referrals/new')).toBe('/referrals/new');
    expect(routeOf('/patients/k9x')).toBe('/patients/:id');
  });
});
