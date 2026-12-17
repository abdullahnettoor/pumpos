// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { DEFAULT_TANK_LEVEL_SETTINGS, deriveTankLevel } from '@pump/shared';
import { TankGauge } from './TankGauge.js';
import { stockOfCapacity } from './stockOfCapacity.js';

afterEach(cleanup);

const level = (currentVolume: number, extra: Record<string, unknown> = {}) =>
  deriveTankLevel({ capacity: 20_000, currentVolume, ...extra }, DEFAULT_TANK_LEVEL_SETTINGS);

// #603: lead with the stock; stock and capacity share one unit and precision.
describe('stockOfCapacity', () => {
  it('reads litres whole, with the % on the capacity line', () => {
    expect(stockOfCapacity(13_000, 20_000, undefined, 65)).toEqual({
      stock: '13,000 L',
      detail: 'of 20,000 L · 65%',
    });
    expect(stockOfCapacity(12_400.4, 12_500, 'litres', 99).stock).toBe('12,400 L');
  });

  it('reads kg for CNG, and no capacity line without a capacity', () => {
    expect(stockOfCapacity(1_200, 2_000, 'kg', 60)).toEqual({
      stock: '1,200 kg',
      detail: 'of 2,000 kg · 60%',
    });
    expect(stockOfCapacity(1_200, 0, 'kg').detail).toBe('');
  });
});

describe('TankGauge', () => {
  it.each(['tube', 'bar'] as const)(
    'shows %% in tone, stock of capacity and days of cover (%s)',
    (variant) => {
      const { container } = render(
        <TankGauge name="Tank 1" level={level(4_000, { daysOfCover: 2.6 })} variant={variant} />,
      );
      const root = container.firstElementChild as HTMLElement;
      expect(root.dataset.tone).toBe('critical');
      expect(screen.getByText('4,000 L').className).toContain('text-danger-fg');
      expect(screen.getByText('of 20,000 L · 20%')).toBeTruthy();
      expect(root.textContent).not.toMatch(/KL/);
      expect(root.textContent).toContain('2.6 days cover');
      expect(screen.getByText('Critical')).toBeTruthy();
      expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('20');
    },
  );

  it('shows the low tone and a cover fallback without sales history', () => {
    render(<TankGauge name="Tank 1" level={level(6_000)} coverFallback="no cover yet" />);
    expect(screen.getByText('6,000 L').className).toContain('text-warning-fg');
    expect(screen.getByText('no cover yet')).toBeTruthy();
  });

  it('flags over-capacity book stock and a pending decantation', () => {
    render(<TankGauge name="Tank 1" level={level(23_000, { waitingOnDecantation: true })} />);
    expect(screen.getByText('of 20,000 L · 115%')).toBeTruthy();
    expect(screen.getByText('Over capacity')).toBeTruthy();
    expect(screen.getByText('Waiting on decantation')).toBeTruthy();
  });

  it('can leave the status lines to the caller', () => {
    render(
      <TankGauge
        name="Tank 1"
        level={level(23_000, { waitingOnDecantation: true })}
        showStatus={false}
      />,
    );
    expect(screen.queryByText('Waiting on decantation')).toBeNull();
  });

  it('keeps the Dashboard size by default and grows the tube at lg (#536)', () => {
    const { container, rerender } = render(<TankGauge name="Tank 1" level={level(4_000)} />);
    const root = () => container.firstElementChild as HTMLElement;
    expect(root().dataset.size).toBe('md');
    expect(screen.getByRole('meter').className).toContain('h-[30px]');
    rerender(<TankGauge name="Tank 1" level={level(4_000)} size="lg" />);
    expect(root().dataset.size).toBe('lg');
    expect(screen.getByRole('meter').className).toContain('h-[64px]');
    // Same tone and words at either size.
    expect(root().dataset.tone).toBe('critical');
    expect(screen.getByText('4,000 L').className).toContain('text-danger-fg');
    expect(screen.getByText('Critical')).toBeTruthy();
  });

  it('keeps an ordinary tank plain: colour only for low or critical', () => {
    render(<TankGauge name="Tank 1" level={level(13_000)} />);
    const head = screen.getByText('13,000 L').className;
    expect(head).toContain('text-ink-strong');
    expect(head).not.toContain('success');
  });

  it('shows a dash for a tank with no capacity', () => {
    render(
      <TankGauge
        name="Tank 1"
        level={deriveTankLevel({ capacity: 0, currentVolume: 10 }, DEFAULT_TANK_LEVEL_SETTINGS)}
      />,
    );
    expect(screen.getByText('—')).toBeTruthy();
  });
});

describe('TankGauge tube layout (#609)', () => {
  it('puts name and cover on the left, stock and capacity right-aligned on the right', () => {
    const { container } = render(
      <TankGauge name="Tank 1" level={level(13_000, { daysOfCover: 10.7 })} />,
    );
    const [left, right] = Array.from(
      container.firstElementChild!.querySelectorAll(':scope > div'),
    ) as HTMLElement[];
    expect(left.textContent).toContain('Tank 1');
    expect(left.textContent).toContain('10.7 days cover');
    expect(right.className).toContain('text-right');
    expect(right.textContent).toContain('13,000 L');
    expect(right.textContent).toContain('of 20,000 L');
  });

  it('applies fuelColor to tube and bar fills while keeping tone text on low/critical (#815)', () => {
    const { container: tubeContainer } = render(
      <TankGauge name="Tank 1" level={level(4_000)} fuelColor="petrol" />,
    );
    expect((tubeContainer.firstElementChild as HTMLElement).dataset.fuel).toBe('petrol');
    expect(tubeContainer.querySelector('.bg-fuel-petrol')).toBeTruthy();
    expect(screen.getByText('4,000 L').className).toContain('text-danger-fg');
    cleanup();

    const { container: barContainer } = render(
      <TankGauge name="Tank 2" level={level(13_000)} variant="bar" fuelColor="diesel" />,
    );
    expect((barContainer.firstElementChild as HTMLElement).dataset.fuel).toBe('diesel');
    expect(barContainer.querySelector('.bg-fuel-diesel')).toBeTruthy();
  });
});

describe('TankGauge liquid variant (#815)', () => {
  it('renders header with percentage when healthy and dual waves in the chamber', () => {
    const { container } = render(
      <TankGauge
        name="Tank 1"
        level={level(13_000, { daysOfCover: 5.4 })}
        variant="liquid"
        fuelColor="petrol"
      />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset.tone).toBe('ok');
    expect(root.dataset.fuel).toBe('petrol');
    expect(screen.getByText('65%')).toBeTruthy();
    expect(screen.getByText('13,000 L').className).toContain('text-ink-strong');
    expect(screen.getByText('of 20,000 L · 65%')).toBeTruthy();
    expect(root.textContent).toContain('5.4 days cover');
    expect(container.querySelector('.pump-tank-wave-back')).toBeTruthy();
    expect(container.querySelector('.pump-tank-wave-front')).toBeTruthy();
    const fill = container.querySelector('.pump-tank-liquid-fill') as HTMLElement;
    expect(fill.style.height).toBe('65%');
    // Meter sits on a non-text visual layer, never wrapping visible text.
    const meter = screen.getByRole('meter');
    expect(meter.getAttribute('aria-valuenow')).toBe('65');
    expect(meter.textContent).toBe('');
  });

  it('keeps fuel color on low/critical while showing status badge, tinted border, and tinted headline', () => {
    const { container } = render(
      <TankGauge
        name="Tank 2"
        level={level(3_000, { daysOfCover: 1.2 })}
        variant="liquid"
        fuelColor="diesel"
      />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset.tone).toBe('critical');
    expect(root.dataset.fuel).toBe('diesel');
    expect(root.className).toContain('border-danger-fg/50');
    expect(screen.getByText('Critical')).toBeTruthy();
    expect(screen.getByText('3,000 L').className).toContain('text-danger-fg');
    cleanup();

    const { container: lowContainer } = render(
      <TankGauge name="Tank 3" level={level(6_000)} variant="liquid" fuelColor="premium" />,
    );
    const lowRoot = lowContainer.firstElementChild as HTMLElement;
    expect(lowRoot.dataset.tone).toBe('low');
    expect(lowRoot.dataset.fuel).toBe('premium');
    expect(lowRoot.className).toContain('border-warning-fg/50');
    expect(screen.getByText('Low')).toBeTruthy();
    expect(screen.getByText('6,000 L').className).toContain('text-warning-fg');
  });

  it('omits liquid fill and waves when empty (0%) and renders subtitle & footer slots', () => {
    const { container } = render(
      <TankGauge
        name="MS"
        subtitle="Tank 1"
        footer={<span>Petrol · MS</span>}
        level={level(0)}
        variant="liquid"
        fuelColor="cng"
      />,
    );
    expect(container.querySelector('.pump-tank-liquid-fill')).toBeNull();
    expect(screen.getByText('Tank 1')).toBeTruthy();
    expect(screen.getByText('Petrol · MS')).toBeTruthy();
  });
});
