// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { VarianceChart, abnormalBandLabels, cumulative, niceCeil } from './VarianceChart.js';
import { TrendChart } from './TrendChart.js';
import { ChartTooltipContent } from './ChartTooltip.js';
import { estimateYAxisWidth } from './useChartType.js';

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class ResizeObserver {
      private callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element) {
        this.callback(
          [
            {
              target,
              contentRect: { width: 800, height: 240 } as DOMRectReadOnly,
            } as ResizeObserverEntry,
          ],
          this as unknown as globalThis.ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => 800);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 800);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => 240);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => 240);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        width: 800,
        height: 240,
        top: 0,
        left: 0,
        right: 800,
        bottom: 240,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  );
});

describe('chart helpers', () => {
  it('rounds axis tops to 1/2/5 steps', () => {
    expect([0, 0.7, 3, 38, 120, 6_42_448].map(niceCeil)).toEqual([1, 1, 5, 50, 200, 10_00_000]);
  });

  it('names only abnormal days for chart bands', () => {
    expect(
      abnormalBandLabels([
        { label: '01 Oct', value: -1 },
        { label: '02 Oct', value: -37, abnormal: true },
        { label: '03 Oct', value: 2 },
      ]),
    ).toEqual(['02 Oct']);
  });

  it('keeps a running total to two decimals', () => {
    expect(cumulative([-9.32, -4.24, 4.72])).toEqual([-9.32, -13.56, -8.84]);
  });

  it('expands Y-axis width for large formatted currency labels so they do not clip', () => {
    const fmtInr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
    expect(estimateYAxisWidth([100, 500], fmtInr, 64)).toBe(64);
    expect(estimateYAxisWidth([12_00_000, 38_00_000], fmtInr, 64)).toBeGreaterThanOrEqual(96);
    expect(estimateYAxisWidth([1_25_00_000], fmtInr, 64)).toBeGreaterThanOrEqual(112);
  });
});

describe('VarianceChart', () => {
  afterEach(cleanup);

  it('defaults to line mode and switches to bar mode via ChartTypeSwitch', async () => {
    const { container, getByLabelText, getByRole } = render(
      <VarianceChart
        unit="L"
        points={[
          { label: '01 Oct', value: -9.3 },
          { label: '02 Oct', value: 4.7 },
          { label: '03 Oct', value: -37.9, abnormal: true },
        ]}
        aria-label="Daily stock variance"
      />,
    );
    expect(getByLabelText('Daily stock variance')).toBeTruthy();
    expect(getByLabelText('Daily stock variance').getAttribute('data-chart-height')).toBe('200');
    expect(container.textContent).not.toContain('undefined');
    expect(getByRole('radio', { name: 'Line' }).getAttribute('aria-checked')).toBe('true');
    expect(getByRole('radio', { name: 'Bar' }).getAttribute('aria-checked')).toBe('false');
    await waitFor(() => {
      expect(container.querySelector('svg.recharts-surface')).toBeTruthy();
      expect(container.querySelectorAll('.recharts-line-curve').length).toBeGreaterThanOrEqual(2);
      expect(container.querySelectorAll('.recharts-bar-rectangle').length).toBe(0);
    });

    fireEvent.click(getByRole('radio', { name: 'Bar' }));
    expect(getByRole('radio', { name: 'Bar' }).getAttribute('aria-checked')).toBe('true');
    await waitFor(() => {
      expect(container.querySelectorAll('.recharts-bar-rectangle').length).toBeGreaterThanOrEqual(
        3,
      );
      expect(container.querySelector('.recharts-line-curve')).toBeTruthy();
    });
  });

  it('hides the switcher when showTypeSwitch is false', () => {
    const { queryByRole } = render(
      <VarianceChart points={[{ label: '01 Oct', value: -5 }]} showTypeSwitch={false} />,
    );
    expect(queryByRole('radiogroup')).toBeNull();
  });

  it('renders nothing without points', () => {
    expect(render(<VarianceChart points={[]} />).container.innerHTML).toBe('');
  });
});

describe('ChartTooltipContent', () => {
  it('renders payload names and token-toned swatches', () => {
    const { getByText, container } = render(
      <ChartTooltipContent
        active
        label="01 Oct"
        format={(value) => `₹${value}`}
        payload={[
          { name: 'Debtors', value: 1200, color: 'var(--color-warning-fg)' },
          { name: 'Previous', value: 900, color: 'var(--color-ink-faint)' },
        ]}
      />,
    );
    expect(getByText('Debtors')).toBeTruthy();
    expect(getByText('₹1200')).toBeTruthy();
    expect(container.querySelector('.bg-warning-fg')).toBeTruthy();
    expect(container.querySelector('.bg-ink-faint')).toBeTruthy();
  });
});

describe('TrendChart', () => {
  afterEach(cleanup);

  it('defaults to line mode and switches to bar mode via ChartTypeSwitch', async () => {
    const { container, getByLabelText, getByRole } = render(
      <TrendChart
        labels={['01 Oct', '02 Oct']}
        series={[
          { name: 'Debtors', values: [10, 20], tone: 'warning' },
          { name: 'Payables', values: [15, 12], tone: 'brand' },
        ]}
        height={320}
        className="report-trend"
        aria-label="Party balances"
      />,
    );
    expect(getByLabelText('Party balances')).toBeTruthy();
    expect(getByLabelText('Party balances').getAttribute('data-chart-height')).toBe('320');
    expect(container.textContent).not.toContain('undefined');
    expect(getByRole('radio', { name: 'Line' }).getAttribute('aria-checked')).toBe('true');
    await waitFor(() => {
      expect(container.querySelector('svg.recharts-surface')).toBeTruthy();
      expect(container.querySelectorAll('.recharts-line-curve').length).toBeGreaterThanOrEqual(2);
      expect(container.querySelectorAll('.recharts-legend-item').length).toBeGreaterThanOrEqual(2);
      expect(container.querySelector('.recharts-legend-wrapper')).toBeTruthy();
    });

    fireEvent.click(getByRole('radio', { name: 'Bar' }));
    expect(getByRole('radio', { name: 'Bar' }).getAttribute('aria-checked')).toBe('true');
    await waitFor(() => {
      expect(container.querySelectorAll('.recharts-bar-rectangle').length).toBeGreaterThanOrEqual(
        4,
      );
    });
  });

  it('renders nothing without labels or series', () => {
    expect(render(<TrendChart labels={[]} series={[]} />).container.innerHTML).toBe('');
  });

  it('supports dashed muted comparison series in line and bar modes', async () => {
    const { container, getByRole } = render(
      <TrendChart
        labels={['01 Oct', '02 Oct']}
        series={[
          { name: 'Current', values: [120, 180], tone: 'brand' },
          { name: 'Comparison', values: [100, 150], tone: 'muted', dashed: true },
        ]}
        height={320}
        aria-label="Sales comparison"
      />,
    );
    await waitFor(() => {
      const curves = container.querySelectorAll('.recharts-line-curve');
      expect(curves.length).toBeGreaterThanOrEqual(2);
      const dashedCurve = Array.from(curves).find(
        (el) => el.getAttribute('stroke-dasharray') === '4 4',
      );
      expect(dashedCurve).toBeTruthy();
      expect(dashedCurve?.getAttribute('stroke')).toBe('var(--color-ink-faint)');
    });

    fireEvent.click(getByRole('radio', { name: 'Bar' }));
    await waitFor(() => {
      const rects = container.querySelectorAll(
        '.recharts-bar-rectangle path, .recharts-bar-rectangle rect',
      );
      expect(rects.length).toBeGreaterThanOrEqual(4);
      const mutedRect = Array.from(rects).find(
        (el) => el.getAttribute('fill') === 'var(--color-ink-faint)',
      );
      expect(mutedRect).toBeTruthy();
    });
  });
});
