// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  TimeInput,
  formatTime12To24,
  formatTime12h,
  formatTimeRange12h,
  parseTime24To12,
} from './index.js';

describe('time conversion helpers', () => {
  it.each([
    ['00:00', { hour: '12', minute: '00', period: 'AM' }, '12:00 AM'],
    ['00:30', { hour: '12', minute: '30', period: 'AM' }, '12:30 AM'],
    ['01:05', { hour: '01', minute: '05', period: 'AM' }, '01:05 AM'],
    ['06:00', { hour: '06', minute: '00', period: 'AM' }, '06:00 AM'],
    ['11:59', { hour: '11', minute: '59', period: 'AM' }, '11:59 AM'],
    ['12:00', { hour: '12', minute: '00', period: 'PM' }, '12:00 PM'],
    ['12:45', { hour: '12', minute: '45', period: 'PM' }, '12:45 PM'],
    ['14:00', { hour: '02', minute: '00', period: 'PM' }, '02:00 PM'],
    ['18:00', { hour: '06', minute: '00', period: 'PM' }, '06:00 PM'],
    ['22:00', { hour: '10', minute: '00', period: 'PM' }, '10:00 PM'],
    ['23:59', { hour: '11', minute: '59', period: 'PM' }, '11:59 PM'],
  ] as const)('round-trips %s ↔ %s', (hhmm, parts, label) => {
    expect(parseTime24To12(hhmm)).toEqual(parts);
    expect(formatTime12h(hhmm)).toBe(label);
    expect(formatTime12To24(parts)).toBe(hhmm);
  });

  it('returns null / empty for invalid values', () => {
    for (const bad of ['', null, undefined, '24:00', '25:10', '12:60', 'abc']) {
      expect(parseTime24To12(bad)).toBeNull();
      expect(formatTime12h(bad)).toBe('');
    }
  });

  it('formats 12-hour ranges with raw fallback for unparseable values', () => {
    expect(formatTimeRange12h('06:00', '14:00')).toBe('06:00 AM – 02:00 PM');
    expect(formatTimeRange12h('22:00', '06:00')).toBe('10:00 PM – 06:00 AM');
    expect(formatTimeRange12h('bad', '14:00')).toBe('bad – 02:00 PM');
  });
});

describe('TimeInput', () => {
  afterEach(cleanup);

  it('renders 12-hour controls and emits canonical 24-hour HH:MM', () => {
    const onChange = vi.fn();
    render(<TimeInput aria-label="Start time" value="06:00" onChange={onChange} />);

    const hour = screen.getByLabelText('Start time hour') as HTMLSelectElement;
    const minute = screen.getByLabelText('Start time minute') as HTMLSelectElement;
    const am = screen.getByRole('radio', { name: 'AM' });
    const pm = screen.getByRole('radio', { name: 'PM' });

    expect(hour.value).toBe('06');
    expect(minute.value).toBe('00');
    expect(am.getAttribute('aria-checked')).toBe('true');
    expect(pm.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(pm);
    expect(onChange).toHaveBeenLastCalledWith('18:00');

    fireEvent.change(hour, { target: { value: '12' } });
    expect(onChange).toHaveBeenLastCalledWith('00:00');

    fireEvent.change(minute, { target: { value: '59' } });
    expect(onChange).toHaveBeenLastCalledWith('06:59');
  });

  it('converts 12:00 AM → 00:00 and 12:00 PM → 12:00 when toggling period', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <TimeInput aria-label="Midnight" value="00:00" onChange={onChange} />,
    );
    expect((screen.getByLabelText('Midnight hour') as HTMLSelectElement).value).toBe('12');
    fireEvent.click(screen.getByRole('radio', { name: 'PM' }));
    expect(onChange).toHaveBeenLastCalledWith('12:00');

    rerender(<TimeInput aria-label="Midnight" value="12:00" onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'AM' }));
    expect(onChange).toHaveBeenLastCalledWith('00:00');
  });

  it('switches AM/PM with arrow keys', () => {
    const onChange = vi.fn();
    render(<TimeInput aria-label="End time" value="08:15" onChange={onChange} />);
    const am = screen.getByRole('radio', { name: 'AM' });
    am.focus();
    fireEvent.keyDown(am, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('20:15');
  });

  it('respects disabled and invalid states and exposes optional hidden name input', () => {
    const { container } = render(
      <TimeInput
        aria-label="Opening"
        name="startTime"
        value="18:30"
        onChange={() => {}}
        disabled
        invalid
      />,
    );
    const group = screen.getByRole('group', { name: 'Opening' });
    expect(group.getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByLabelText('Opening hour') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByLabelText('Opening minute') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByRole('radio', { name: 'AM' }) as HTMLButtonElement).disabled).toBe(true);
    const hidden = container.querySelector(
      'input[type="hidden"][name="startTime"]',
    ) as HTMLInputElement;
    expect(hidden.value).toBe('18:30');
  });

  it('only fires onBlur when focus leaves the control group', () => {
    const onBlur = vi.fn();
    render(
      <div>
        <TimeInput aria-label="Shift start" value="06:00" onChange={() => {}} onBlur={onBlur} />
        <button type="button">Outside</button>
      </div>,
    );
    const hour = screen.getByLabelText('Shift start hour');
    const minute = screen.getByLabelText('Shift start minute');
    const outside = screen.getByRole('button', { name: 'Outside' });

    fireEvent.blur(hour, { relatedTarget: minute });
    expect(onBlur).not.toHaveBeenCalled();

    fireEvent.blur(minute, { relatedTarget: outside });
    expect(onBlur).toHaveBeenCalledTimes(1);
  });

  it('coerces an empty value to 12:00 AM defaults on partial edit', () => {
    const onChange = vi.fn();
    render(<TimeInput aria-label="Unset" value="" onChange={onChange} />);

    fireEvent.change(screen.getByLabelText('Unset hour'), { target: { value: '05' } });
    expect(onChange).toHaveBeenLastCalledWith('05:00');

    fireEvent.change(screen.getByLabelText('Unset minute'), { target: { value: '30' } });
    expect(onChange).toHaveBeenLastCalledWith('00:30');

    fireEvent.click(screen.getByRole('radio', { name: 'PM' }));
    expect(onChange).toHaveBeenLastCalledWith('12:00');
  });

  it('clears via the button or Backspace/Delete only when clearable', () => {
    const onChange = vi.fn();
    const onBlur = vi.fn();
    const { rerender } = render(
      <TimeInput aria-label="Unload time" value="14:30" onChange={onChange} onBlur={onBlur} />,
    );
    expect(screen.queryByRole('button', { name: 'Clear Unload time' })).toBeNull();
    fireEvent.keyDown(screen.getByLabelText('Unload time hour'), { key: 'Backspace' });
    fireEvent.keyDown(screen.getByLabelText('Unload time minute'), { key: 'Delete' });
    expect(onChange).not.toHaveBeenCalled();

    rerender(
      <TimeInput
        aria-label="Unload time"
        value="14:30"
        onChange={onChange}
        onBlur={onBlur}
        clearable
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear Unload time' }));
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(document.activeElement).toBe(screen.getByLabelText('Unload time hour'));
    expect(onBlur).not.toHaveBeenCalled();

    onChange.mockClear();
    fireEvent.keyDown(screen.getByLabelText('Unload time minute'), { key: 'Backspace' });
    expect(onChange).toHaveBeenCalledWith('');
    expect(document.activeElement).toBe(screen.getByLabelText('Unload time hour'));

    onChange.mockClear();
    fireEvent.keyDown(screen.getByRole('radio', { name: 'PM' }), { key: 'Delete' });
    expect(onChange).toHaveBeenCalledWith('');

    rerender(<TimeInput aria-label="Unload time" value="" onChange={onChange} clearable />);
    expect(screen.queryByRole('button', { name: 'Clear Unload time' })).toBeNull();

    rerender(
      <TimeInput aria-label="Unload time" value="14:30" onChange={onChange} clearable disabled />,
    );
    expect(screen.queryByRole('button', { name: 'Clear Unload time' })).toBeNull();
  });
});
