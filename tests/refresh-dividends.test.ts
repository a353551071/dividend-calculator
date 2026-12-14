import { describe, expect, it } from 'vitest';
import {
  buildTickerEntry,
  computeCadenceGap,
  computeCadenceLabel,
  projectNextDates,
} from '../scripts/refresh_dividends.mjs';

function ts(iso: string): number {
  return Math.floor(Date.parse(`${iso}T14:30:00Z`) / 1000);
}

describe('refresh_dividends cadence and projection', () => {
  it('computes quarterly cadence and preserves SCHD Q4 phase', () => {
    const items = [
      { ts: ts('2025-12-10'), amount: 0.278 },
      { ts: ts('2026-03-25'), amount: 0.257 },
      { ts: ts('2026-06-24'), amount: 0.253 },
      { ts: ts('2026-09-23'), amount: 0.267 },
      { ts: ts('2026-12-09'), amount: 0.28 },
    ];
    const gap = computeCadenceGap(items);
    expect(gap).not.toBeNull();
    expect(computeCadenceLabel(gap!)).toBe('quarterly');

    const entry = buildTickerEntry(items, 34.02, ts('2026-12-14'));
    expect(entry.cadence).toBe('quarterly');
    expect(entry.lastExDate).toBe('2026-12-09');
    expect(entry.lastAmount).toBe(0.28);
    expect(entry.projectedNext[0]).toBe('2027-03-25');
    expect(entry.ttmYieldPct).toBeCloseTo(3.11, 2);
  });

  it('computes monthly cadence and projects next date', () => {
    const items = [
      { ts: ts('2026-08-19'), amount: 0.64 },
      { ts: ts('2026-09-16'), amount: 0.634 },
      { ts: ts('2026-10-21'), amount: 0.634 },
      { ts: ts('2026-11-18'), amount: 0.584 },
    ];
    const gap = computeCadenceGap(items);
    expect(gap).not.toBeNull();
    expect(computeCadenceLabel(gap!)).toBe('monthly');
    expect(Math.round(gap! / 86400)).toBe(28);

    const proj = projectNextDates(items, gap!, 2);
    expect(proj.length).toBe(2);
    expect(new Date(proj[0] * 1000).toISOString().slice(0, 10)).toBe('2026-12-16');
  });
});
