// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { DEFAULT_TANK_LEVEL_SETTINGS, deriveTankLevel } from '@pump/shared';
import type { TankGauge } from '../../lib/home/figures.js';
import { TankGauges } from './TankGauges.js';

afterEach(cleanup);

const tank = (
  n: number,
  opts: {
    currentVolume?: number;
    capacity?: number;
    daysOfCover?: number | null;
    waitingOnDecantation?: boolean;
  } = {},
): TankGauge => {
  const capacity = opts.capacity ?? 10_000;
  const currentVolume = opts.currentVolume ?? 6_000;
  const tankLevel = deriveTankLevel(
    {
      capacity,
      currentVolume,
      daysOfCover: opts.daysOfCover ?? null,
      waitingOnDecantation: opts.waitingOnDecantation ?? false,
    },
    DEFAULT_TANK_LEVEL_SETTINGS,
  );
  return {
    id: `t${n}`,
    title: `DEMO-HSD-${n}`,
    tankName: `Tank ${n}`,
    productId: `p${n}`,
    productName: 'Diesel',
    productCode: `DEMO-HSD-${n}`,
    pct: tankLevel.pct,
    fill: tankLevel.fill,
    stock: `${currentVolume.toLocaleString('en-IN')} L`,
    detail: capacity ? `of ${capacity.toLocaleString('en-IN')} L · ${tankLevel.pct}%` : '',
    level: tankLevel.tone,
    cover: opts.daysOfCover ? `${opts.daysOfCover} days` : '',
    waitingOnDecantation: tankLevel.waitingOnDecantation,
    fuelColor: 'diesel',
    unit: 'L',
    tankLevel,
  };
};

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
    [3, 'grid-cols-2'],
    [4, 'grid-cols-2'],
  ])('%i tank(s) use %s', (count, cls) => {
    const names = columnsFor(count)
      .split(/\s+/)
      .filter((c) => c.startsWith('grid-cols-'));
    expect(names).toEqual([cls]);
    cleanup();
  });

  it('renders one liquid card per tank with fuel color identity', () => {
    const { container } = render(<TankGauges tanks={[tank(1), tank(2)]} />);
    expect(container.querySelectorAll('[data-level]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-fuel="diesel"]')).toHaveLength(2);
    expect(container.querySelectorAll('.pump-tank-wave-front')).toHaveLength(2);
  });

  it('shows low-stock state and waiting on decantation together', () => {
    const { getByText } = render(
      <TankGauges tanks={[tank(1, { currentVolume: 800, waitingOnDecantation: true })]} />,
    );
    expect(getByText('800 L', { exact: false }).className).toContain('text-danger-fg');
    expect(getByText('Tank 1')).toBeTruthy();
    expect(getByText('Diesel')).toBeTruthy();
    expect(getByText('of 10,000 L · 8%')).toBeTruthy();
    expect(getByText('Waiting on decantation')).toBeTruthy();
    expect(getByText('Critical')).toBeTruthy();
  });

  it('leads with the stock, plain unless the tank is low or critical (#609)', () => {
    const { getByText } = render(<TankGauges tanks={[tank(1)]} />);
    const head = getByText('6,000 L', { exact: false });
    expect(head.className).toContain('text-ink-strong');
    expect(head.className).not.toContain('text-success-fg');
    expect(getByText('of 10,000 L · 60%')).toBeTruthy();
    expect(getByText('60%')).toBeTruthy();
  });

  it('calls onSelect with the tank object when a tank card is tapped', () => {
    const onSelect = vi.fn();
    const t = tank(1);
    const { getByRole } = render(<TankGauges tanks={[t]} onSelect={onSelect} />);
    fireEvent.click(getByRole('button', { name: /Tank 1/ }));
    expect(onSelect).toHaveBeenCalledWith(t);
  });

  it('names the tone with the shared model words (desktop parity)', () => {
    const { getByText } = render(<TankGauges tanks={[tank(1, { currentVolume: 3_000 })]} />);
    expect(getByText('Low')).toBeTruthy();
  });
});

describe('TankGauges text size (#611 review)', () => {
  it('sets percent and cover at 12px, never 10px', () => {
    const { container, getByText } = render(<TankGauges tanks={[tank(1, { daysOfCover: 2.6 })]} />);
    expect(container.innerHTML).not.toContain('text-[10px]');
    expect(getByText('60%').className).toContain('text-[12px]');
    expect(getByText('2.6').parentElement!.className).toContain('text-[12px]');
  });
});
