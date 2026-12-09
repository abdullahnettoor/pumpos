// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { cleanup, render } from '@testing-library/react';
import { VarianceChart, cumulative, niceCeil } from './VarianceChart.js';
import { TrendChart } from './TrendChart.js';

describe('chart helpers', () => {
  it('rounds axis tops to 1/2/5 steps', () => {
    expect([0, 0.7, 3, 38, 120, 6_42_448].map(niceCeil)).toEqual([1, 1, 5, 50, 200, 10_00_000]);
  });

  it('keeps a running total to two decimals', () => {
    expect(cumulative([-9.32, -4.24, 4.72])).toEqual([-9.32, -13.56, -8.84]);
  });
});

describe('VarianceChart', () => {
  afterEach(cleanup);

  it('draws red loss and green excess bars and bands abnormal days', () => {
    const { container } = render(
      <VarianceChart
        unit="L"
        points={[
          { label: '01 Oct', value: -9.3 },
          { label: '02 Oct', value: 4.7 },
          { label: '03 Oct', value: -37.9, abnormal: true },
        ]}
      />,
    );
    const bars = [...container.querySelectorAll('rect')].filter((r) => r.querySelector('title'));
    expect(bars.map((b) => b.getAttribute('fill'))).toEqual([
      'var(--color-danger-fg)',
      'var(--color-success-fg)',
      'var(--color-danger-fg)',
    ]);
    expect(container.querySelectorAll('rect[fill="var(--color-danger-bg)"]')).toHaveLength(1);
    expect(bars[2].textContent).toBe('03 Oct: -37.9 L · cumulative -42.5 L');
  });

  it('shows a single zero cumulative tick when every value is zero', () => {
    const { container } = render(
      <VarianceChart
        points={[
          { label: '01 Oct', value: 0 },
          { label: '02 Oct', value: 0 },
        ]}
      />,
    );
    const cumTicks = [...container.querySelectorAll('text')].filter((t) =>
      (t.textContent ?? '').endsWith('0'),
    );
    expect(cumTicks.filter((t) => t.getAttribute('x') === String(720 - 56 + 6))).toHaveLength(1);
  });

  it('renders nothing without points', () => {
    expect(render(<VarianceChart points={[]} />).container.innerHTML).toBe('');
  });
});

describe('TrendChart', () => {
  afterEach(cleanup);

  it('draws one line and legend entry per series', () => {
    const { container, getByText } = render(
      <TrendChart
        labels={['01 Oct', '02 Oct']}
        series={[
          { name: 'Debtors', values: [10, 20], tone: 'warning' },
          { name: 'Payables', values: [15, 12], tone: 'brand' },
        ]}
      />,
    );
    expect(container.querySelectorAll('path')).toHaveLength(2);
    expect(getByText('Debtors').tagName).toBe('LI');
    expect(getByText('Payables').tagName).toBe('LI');
    expect(getByText('Debtors').textContent).toBe('Debtors');
  });
});
