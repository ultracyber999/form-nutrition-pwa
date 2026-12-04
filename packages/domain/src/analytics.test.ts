import { describe, expect, it } from 'vitest';
import { resolveDateRange } from './analytics';
// PE-02/03 regression: shared date-range authority.
describe('resolveDateRange', () => {
  it('current and previous week resolve distinct Sunday-calendar boundaries', () => {
    // referenceDate 2026-12-04 is a Friday (dow 5)
    const cur = resolveDateRange('week', '2026-12-04', 'Asia/Jerusalem');
    expect(cur.startDate).toBe('2026-11-29');
    expect(cur.endDate).toBe('2026-12-05');
    expect(cur.periodComplete).toBe(false); // week still in progress
    expect(cur.comparisonStartDate).toBe('2026-11-22');
    expect(cur.comparisonEndDate).toBe('2026-11-28');
    const prev = resolveDateRange('prev-week', '2026-12-04', 'Asia/Jerusalem');
    expect(prev.startDate).toBe('2026-11-22');
    expect(prev.endDate).toBe('2026-11-28');
    expect(prev.periodComplete).toBe(true);
    // distinct selections never share the same range
    expect(cur.startDate).not.toBe(prev.startDate);
  });
  it('custom range validates ordering and derives comparison period', () => {
    const r = resolveDateRange('custom', '2026-12-04', 'Asia/Jerusalem', { startDate: '2026-11-01', endDate: '2026-11-10' });
    expect(r.comparisonStartDate).toBe('2026-10-22');
    expect(r.comparisonEndDate).toBe('2026-10-31');
    expect(() => resolveDateRange('custom', '2026-12-04', 'Asia/Jerusalem', { startDate: '2026-11-10', endDate: '2026-11-01' })).toThrow();
  });
  it('future-dated observations cannot enter a resolved window beyond reference', () => {
    const cur = resolveDateRange('30d', '2026-12-04', 'Asia/Jerusalem');
    expect(cur.endDate).toBe('2026-12-04');
  });
});
