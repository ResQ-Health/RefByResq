import { describe, expect, it } from 'vitest';
import { currencyFor, formatMoney } from './currency';
import { formatTotal } from './format';

describe('local currency', () => {
  it('maps countries, defaults to naira', () => {
    expect(currencyFor('NG')).toBe('NGN');
    expect(currencyFor('gh')).toBe('GHS');
    expect(currencyFor('DE')).toBe('EUR');
    expect(currencyFor('US')).toBe('USD');
    expect(currencyFor('ZZ')).toBe('NGN');
    expect(currencyFor(null)).toBe('NGN');
  });
  it('shows zero, not "Price pending", on totals', () => {
    expect(formatTotal(0, 'NGN')).toBe('₦0');
    expect(formatTotal(undefined, 'USD')).toBe('$0');
    expect(formatTotal(0, 'GBP')).toBe('£0');
    expect(formatTotal(18000, 'USD')).toContain('18,000');
    expect(formatMoney(0, 'KES')).toMatch(/0$/);
  });
});
