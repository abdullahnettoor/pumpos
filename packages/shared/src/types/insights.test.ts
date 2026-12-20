import { describe, expect, it } from 'vite-plus/test';
import {
  INSIGHTS_MAX_RANGE_DAYS,
  INSIGHTS_WEEKDAYS,
  insightsDelta,
  resolveInsightsComparisonRange,
  resolveInsightsPresetRange,
  weekdayOfBusinessDate,
} from './insights.js';

describe('insights range presets', () => {
  it('resolves this_week from Monday through referenceDate (ISO week)', () => {
    // 2026-03-11 is a Wednesday -> Mon 2026-03-09
    expect(resolveInsightsPresetRange('this_week', '2026-03-11')).toEqual({
      from: '2026-03-09',
      to: '2026-03-11',
    });
    // Monday itself
    expect(resolveInsightsPresetRange('this_week', '2026-03-09')).toEqual({
      from: '2026-03-09',
      to: '2026-03-09',
    });
    // Sunday 2026-03-15 -> Mon 2026-03-09
    expect(resolveInsightsPresetRange('this_week', '2026-03-15')).toEqual({
      from: '2026-03-09',
      to: '2026-03-15',
    });
  });

  it('resolves this_month from the 1st of the month through referenceDate', () => {
    expect(resolveInsightsPresetRange('this_month', '2026-03-10')).toEqual({
      from: '2026-03-01',
      to: '2026-03-10',
    });
    expect(resolveInsightsPresetRange('this_month', '2028-02-29')).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    });
  });

  it('resolves last_30_days as 30 inclusive days ending on referenceDate', () => {
    expect(resolveInsightsPresetRange('last_30_days', '2026-03-10')).toEqual({
      from: '2026-02-09',
      to: '2026-03-10',
    });
    // Across leap day in 2024
    expect(resolveInsightsPresetRange('last_30_days', '2024-03-01')).toEqual({
      from: '2024-02-01',
      to: '2024-03-01',
    });
  });

  it('resolves this_quarter from quarter start (Jan/Apr/Jul/Oct) through referenceDate', () => {
    expect(resolveInsightsPresetRange('this_quarter', '2026-03-10')).toEqual({
      from: '2026-01-01',
      to: '2026-03-10',
    });
    expect(resolveInsightsPresetRange('this_quarter', '2026-05-15')).toEqual({
      from: '2026-04-01',
      to: '2026-05-15',
    });
    expect(resolveInsightsPresetRange('this_quarter', '2026-08-20')).toEqual({
      from: '2026-07-01',
      to: '2026-08-20',
    });
    expect(resolveInsightsPresetRange('this_quarter', '2026-12-31')).toEqual({
      from: '2026-10-01',
      to: '2026-12-31',
    });
  });

  it('handles custom preset with the supplied range and throws without one', () => {
    const custom = { from: '2026-01-05', to: '2026-01-20' };
    expect(resolveInsightsPresetRange('custom', '2026-03-10', custom)).toEqual(custom);
    expect(() => resolveInsightsPresetRange('custom', '2026-03-10')).toThrow();
  });

  it('exports max range cap of 366 days (leap year inclusive)', () => {
    expect(INSIGHTS_MAX_RANGE_DAYS).toBe(366);
  });
});

describe('resolveInsightsComparisonRange', () => {
  it('computes previous_period with equal length immediately before from', () => {
    expect(
      resolveInsightsComparisonRange({ from: '2026-03-04', to: '2026-03-10' }, 'previous_period'),
    ).toEqual({ from: '2026-02-25', to: '2026-03-03' });

    // Single day
    expect(
      resolveInsightsComparisonRange({ from: '2026-03-01', to: '2026-03-01' }, 'previous_period'),
    ).toEqual({ from: '2026-02-28', to: '2026-02-28' });
  });

  it('computes same_period_last_year and clamps Feb 29 on non-leap years', () => {
    expect(
      resolveInsightsComparisonRange(
        { from: '2024-02-01', to: '2024-02-29' },
        'same_period_last_year',
      ),
    ).toEqual({ from: '2023-02-01', to: '2023-02-28' });

    expect(
      resolveInsightsComparisonRange(
        { from: '2024-02-29', to: '2024-02-29' },
        'same_period_last_year',
      ),
    ).toEqual({ from: '2023-02-28', to: '2023-02-28' });

    // Non-leap Feb 1-28 vs leap year prior keeps Feb 1-28 cleanly
    expect(
      resolveInsightsComparisonRange(
        { from: '2025-02-01', to: '2025-02-28' },
        'same_period_last_year',
      ),
    ).toEqual({ from: '2024-02-01', to: '2024-02-28' });

    expect(
      resolveInsightsComparisonRange(
        { from: '2026-04-01', to: '2026-06-30' },
        'same_period_last_year',
      ),
    ).toEqual({ from: '2025-04-01', to: '2025-06-30' });
  });

  it('returns custom comparison range when provided and throws if missing', () => {
    const custom = { from: '2025-01-01', to: '2025-01-15' };
    expect(
      resolveInsightsComparisonRange({ from: '2026-03-01', to: '2026-03-15' }, 'custom', custom),
    ).toEqual(custom);
    expect(() =>
      resolveInsightsComparisonRange({ from: '2026-03-01', to: '2026-03-15' }, 'custom'),
    ).toThrow();
  });
});

describe('insightsDelta & weekday helpers', () => {
  it('computes diff and rounded percentage change', () => {
    expect(insightsDelta(1200, 1000)).toEqual({
      current: 1200,
      previous: 1000,
      diff: 200,
      pct: 20,
    });
    expect(insightsDelta(500, 0)).toEqual({
      current: 500,
      previous: 0,
      diff: 500,
      pct: null,
    });
    expect(insightsDelta(900.1, 1000)).toEqual({
      current: 900.1,
      previous: 1000,
      diff: -99.9,
      pct: -10,
    });
  });

  it('orders weekdays Mon..Sun with JS DOW numbering', () => {
    expect(INSIGHTS_WEEKDAYS.map((w) => w.label)).toEqual([
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
      'Sun',
    ]);
    expect(weekdayOfBusinessDate('2026-03-09')).toBe(1); // Monday
    expect(weekdayOfBusinessDate('2026-03-15')).toBe(0); // Sunday
  });
});
