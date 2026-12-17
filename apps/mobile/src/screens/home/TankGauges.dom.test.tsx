// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { TankGauge } from '../../lib/home/figures.js';
import { TankGauges } from './TankGauges.js';

afterEach(cleanup);

const tank = (n: number): TankGauge => ({
  id: `t${n}`,
  title: `DEMO-HSD-${n}`,
  tankName: `Tank ${n}`,
  productId: `p${n}`,
  productName: 'Diesel',
  productCode: `DEMO-HSD-${n}`,
  pct: 60,
  fill: 60,
  stock: '6,000 L',
  detail: 'of 10,000 L · 60%',
  level: 'ok',
  cover: '',
  waitingOnDecantation: false,
});

const columnsFor = (count: number) => {
  const { container } = render(
    <TankGauges tanks={Array.from({ length: count }, (_, i) => tank(i + 1))} />,
  );
  return (container.firstElementChild as HTMLElement).className;
};

describe('TankGauges grid', () => {
  it.each([
    [1, 'grid-cols-1'],
    [2, 'grid-cols-2'],
    [3, 'grid-cols-3'],
    [4, 'grid-cols-3'],
  ])('%i tank(s) use %s', (count, cls) => {
    const names = columnsFor(count)
      .split(/\s+/)
      .filter((c) => c.startsWith('grid-cols-'));
    expect(names).toEqual([cls]);
    cleanup();
  });

  it('renders one card per tank', () => {
    const { container } = render(<TankGauges tanks={[tank(1), tank(2)]} />);
    expect(container.querySelectorAll('[data-level]')).toHaveLength(2);
  });

  it('shows low-stock state and waiting on decantation together', () => {
    const { getByText, queryByText } = render(
      <TankGauges
        tanks={[
          {
            ...tank(1),
            level: 'critical',
            pct: 8,
            stock: '800 L',
            detail: 'of 10,000 L · 8%',
            waitingOnDecantation: true,
          },
        ]}
      />,
    );
    expect(getByText('800 L', { exact: false }).className).toContain('text-bad');
    expect(queryByText('of 10,000 L')).toBeNull();
    expect(queryByText('DEMO-HSD-1')).toBeNull();
    expect(getByText('Tank 1')).toBeTruthy();
    expect(getByText('Diesel')).toBeTruthy();
    expect(getByText('8%')).toBeTruthy();
    expect(getByText('Waiting on decantation')).toBeTruthy();
    expect(getByText('Critical')).toBeTruthy();
  });

  it('leads with the stock, plain unless the tank is low or critical (#609)', () => {
    const { getByText, queryByText } = render(<TankGauges tanks={[tank(1)]} />);
    const head = getByText('6,000 L', { exact: false });
    expect(head.className).toContain('text-text-high');
    expect(head.className).not.toContain('text-good');
    expect(queryByText('of 10,000 L')).toBeNull();
    expect(getByText('60%')).toBeTruthy();
  });

  it('calls onSelect when a tank card is tapped', () => {
    const onSelect = vi.fn();
    const t = tank(1);
    const { getByRole } = render(<TankGauges tanks={[t]} onSelect={onSelect} />);
    fireEvent.click(getByRole('button', { name: /Tank 1/ }));
    expect(onSelect).toHaveBeenCalledWith(t);
  });

  it('names the tone with the shared model words (desktop parity)', () => {
    const { getByText } = render(<TankGauges tanks={[{ ...tank(1), level: 'low', pct: 30 }]} />);
    expect(getByText('Low')).toBeTruthy();
  });
});

describe('TankGauges text size (#611 review)', () => {
  it('sets percent and cover at 12px, never 10px', () => {
    const { container, getByText } = render(
      <TankGauges tanks={[{ ...tank(1), cover: '2.6 days' }]} />,
    );
    expect(container.innerHTML).not.toContain('text-[10px]');
    expect(getByText('60%').className).toContain('text-xs');
    expect(getByText('2.6 days').className).toContain('text-xs');
  });
});
