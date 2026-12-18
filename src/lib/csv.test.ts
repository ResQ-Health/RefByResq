import { describe, expect, it } from 'vitest';
import { toCsv } from './csv';

describe('toCsv', () => {
  it('quotes commas, quotes and new lines', () => {
    expect(toCsv([['a,b', 'say "hi"', 'x\ny', 3]])).toBe('﻿"a,b","say ""hi""","x\ny",3');
  });
  it('defuses spreadsheet formulas', () => {
    expect(toCsv([['=HYPERLINK("x")', '+1', '-2', '@SUM']])).toBe(`﻿"'=HYPERLINK(""x"")",'+1,'-2,'@SUM`);
  });
});
