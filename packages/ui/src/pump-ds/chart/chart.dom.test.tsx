// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { cleanup, render } from '@testing-library/react';
import { VarianceChart, cumulative, niceCeil } from './VarianceChart.js';
import { TrendChart } from './TrendChart.js';
import { ChartTooltipContent } from './ChartTooltip.js';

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

  it('renders responsive variance chart content', () => {
    const { container, getByLabelText } = render(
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
        payload={[{ name: 'Debtors', value: 1200, color: 'var(--color-danger-fg)' }]}
      />,
    );
    expect(getByText('Debtors')).toBeTruthy();
    expect(getByText('1200')).toBeTruthy();
    expect(container.querySelector('.bg-danger-fg')).toBeTruthy();
  });
});

describe('TrendChart', () => {
  afterEach(cleanup);

  it('renders a labelled responsive multi-series chart', () => {
    const { container, getByLabelText } = render(
      <TrendChart
        labels={['01 Oct', '02 Oct']}
        series={[
          { name: 'Debtors', values: [10, 20], tone: 'warning' },
          { name: 'Payables', values: [15, 12], tone: 'brand' },
        ]}
        height={240}
        className="report-trend"
        aria-label="Party balances"
      />,
    );
    expect(getByLabelText('Party balances')).toBeTruthy();
    expect(getByLabelText('Party balances').getAttribute('data-chart-height')).toBe('240');
    expect(container.textContent).not.toContain('undefined');
  });

  it('renders nothing without labels or series', () => {
    expect(render(<TrendChart labels={[]} series={[]} />).container.innerHTML).toBe('');
  });
});
