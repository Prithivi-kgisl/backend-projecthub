import {
  safeTrim,
  safeLower,
  safeUpper,
  isNonEmptyString,
  validateDateRange,
  sanitizeExcelCell,
} from '../../src/utils/validation.js';

describe('Validation & Sanitization Helpers (UNIT)', () => {
  it('UNIT-001 sanitizeExcelCell escapes dangerous formula prefixes without altering numbers or dates', () => {
    expect(sanitizeExcelCell('=SUM(1,1)')).toBe("'=SUM(1,1)");
    expect(sanitizeExcelCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(sanitizeExcelCell('-1+2')).toBe("'-1+2");
    expect(sanitizeExcelCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeExcelCell('\t1+1')).toBe("'\t1+1");
    expect(sanitizeExcelCell('\r=1')).toBe("'\r=1");

    expect(sanitizeExcelCell('Normal Proposal Title')).toBe('Normal Proposal Title');
    expect(sanitizeExcelCell(12345)).toBe(12345);
    const dt = new Date('2026-12-01T00:00:00Z');
    expect(sanitizeExcelCell(dt)).toBe(dt);
    expect(sanitizeExcelCell(null)).toBeNull();
  });

  it('UNIT-002 safeTrim/safeLower/safeUpper safely ignore non-string objects (NoSQL injection guard)', () => {
    expect(safeTrim({ $ne: '' })).toBe('');
    expect(safeLower({ $gt: '' })).toBe('');
    expect(safeUpper(123)).toBe('');
    expect(isNonEmptyString({ $ne: null })).toBe(false);
    expect(isNonEmptyString('   ')).toBe(false);
    expect(isNonEmptyString(' hello ')).toBe(true);
    expect(safeTrim(' hello ')).toBe('hello');
  });

  it('UNIT-003 validateDateRange detects inverted ranges', () => {
    expect(validateDateRange('2026-08-01', '2026-08-10')).toBeNull();
    expect(validateDateRange('2026-08-10', '2026-08-01')).toMatch(/cannot be before/i);
  });
});
