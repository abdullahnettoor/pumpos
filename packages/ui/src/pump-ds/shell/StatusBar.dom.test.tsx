// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StatusBar } from './StatusBar.js';
import type { BusinessDayOption } from './TopBar.js';

afterEach(cleanup);

const baseProps = {
  syncStatus: 'online' as const,
  businessDate: '09 Jul 2026',
  businessDayStatus: 'open' as const,
};

describe('StatusBar sync segment', () => {
  it('shows a synced label when online', () => {
    render(<StatusBar {...baseProps} />);
    expect(screen.getByTestId('statusbar-sync').textContent).toContain('Synced');
  });

  it('surfaces the pending count while pending', () => {
    render(<StatusBar {...baseProps} syncStatus="pending" pendingSyncCount={4} />);
    expect(screen.getByTestId('statusbar-sync').textContent).toContain('Pending 4');
  });

  it('reports offline with queued writes', () => {
    render(<StatusBar {...baseProps} syncStatus="offline" pendingSyncCount={3} />);
    expect(screen.getByTestId('statusbar-sync').textContent).toContain('3 pending');
  });
});

describe('StatusBar business day', () => {
  it('renders the current business day and its status', () => {
    render(<StatusBar {...baseProps} />);
    const seg = screen.getByTestId('statusbar-business-day');
    expect(seg.textContent).toContain('09 Jul 2026');
    expect(seg.textContent).toContain('Open');
  });

  it('hides the business-day segment before the station is ready', () => {
    render(<StatusBar {...baseProps} showBusinessDay={false} />);
    expect(screen.queryByTestId('statusbar-business-day')).toBeNull();
  });

  it('exposes the business-day segment as a menu trigger', () => {
    const days: BusinessDayOption[] = [
      {
        date: '2026-07-07',
        label: 'Mon, 07 Jul',
        status: 'open',
        openShiftCount: 1,
        closedShiftCount: 2,
      },
    ];
    const onSelect = vi.fn();
    render(<StatusBar {...baseProps} businessDays={days} onSelectBusinessDay={onSelect} />);

    // The dropdown itself is a Radix portal that jsdom can't fully drive; the
    // contract at this seam is that the day is a menu trigger (aria-haspopup),
    // its content and selection wiring are covered by the shared Menu tests.
    const trigger = screen.getByTestId('statusbar-business-day');
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
  });
});

describe('StatusBar past-open warning', () => {
  it('appears only when past days are open', () => {
    const days: BusinessDayOption[] = [
      { date: '2026-07-07', label: 'Mon, 07 Jul' },
      { date: '2026-07-06', label: 'Sun, 06 Jul' },
    ];
    render(<StatusBar {...baseProps} businessDays={days} />);
    expect(screen.getByTestId('statusbar-past-open-warning').textContent).toContain(
      '2 past days open',
    );
  });

  it('is absent when no past days are open', () => {
    render(<StatusBar {...baseProps} />);
    expect(screen.queryByTestId('statusbar-past-open-warning')).toBeNull();
  });
});

describe('StatusBar open shift', () => {
  it('shows the open-shift indicator when a shift is open', () => {
    render(<StatusBar {...baseProps} openShiftLabel="Shift 2 · 6h 12m" />);
    expect(screen.getByTestId('statusbar-shift').textContent).toContain('Shift 2 · 6h 12m');
  });

  it('lists both open Shifts and navigates to the selected one', () => {
    const onSelectShift = vi.fn();
    const first = {
      id: 'sh-1',
      businessDate: '2026-07-09',
      shiftSequence: 1,
      duCodes: ['DU1'],
      templateName: 'Morning',
      openedAt: '2026-07-09T01:00:00Z',
    };
    render(
      <StatusBar
        {...baseProps}
        openShiftLabel="2 shifts open"
        openShifts={[first, { ...first, id: 'sh-2', shiftSequence: 2, duCodes: ['DU2'] }]}
        onSelectShift={onSelectShift}
      />,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: '2 shifts open' }), { key: 'Enter' });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 300);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Shift 20260709-2 · DU2' }));
    } finally {
      vi.useRealTimers();
    }
    expect(onSelectShift).toHaveBeenCalledWith('sh-2');
  });

  it('shows nothing shift-related when no shift is open', () => {
    render(<StatusBar {...baseProps} />);
    expect(screen.queryByTestId('statusbar-shift')).toBeNull();
  });
});

describe('StatusBar version / update', () => {
  it('shows the plain version when up to date (web and desktop)', () => {
    render(<StatusBar {...baseProps} appVersion="1.4.2" />);
    expect(screen.getByTestId('statusbar-version').textContent).toContain('v1.4.2');
    expect(screen.queryByTestId('statusbar-update')).toBeNull();
  });

  it('swaps to an update chip and fires the callback when an update is available', () => {
    const onUpdate = vi.fn();
    render(
      <StatusBar
        {...baseProps}
        appVersion="1.4.2"
        updateAvailableVersion="1.5.0"
        onUpdate={onUpdate}
      />,
    );
    const chip = screen.getByTestId('statusbar-update');
    expect(chip.textContent).toContain('Update to v1.5.0');
    expect(screen.queryByTestId('statusbar-version')).toBeNull();
    fireEvent.click(chip);
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it('keeps the version static when no check handler is given (web)', () => {
    render(<StatusBar {...baseProps} appVersion="1.4.2" />);
    expect(screen.getByTestId('statusbar-version').tagName).not.toBe('BUTTON');
  });

  it('runs a manual check when the version is clicked (desktop)', () => {
    const onCheckUpdates = vi.fn();
    render(<StatusBar {...baseProps} appVersion="1.4.2" onCheckUpdates={onCheckUpdates} />);
    const version = screen.getByRole('button', { name: 'v1.4.2' });
    expect(version.getAttribute('title')).toBe('Check for updates');
    fireEvent.click(version);
    expect(onCheckUpdates).toHaveBeenCalledTimes(1);
  });

  it('reads "Checking…" while a manual check runs', () => {
    render(
      <StatusBar {...baseProps} appVersion="1.4.2" onCheckUpdates={() => {}} checkingUpdates />,
    );
    const version = screen.getByTestId('statusbar-version') as HTMLButtonElement;
    expect(version.textContent).toBe('Checking\u2026');
    expect(version.disabled).toBe(true);
  });

  it('renders no version segment when the version is unknown', () => {
    render(<StatusBar {...baseProps} />);
    expect(screen.queryByTestId('statusbar-version')).toBeNull();
    expect(screen.queryByTestId('statusbar-update')).toBeNull();
  });

  it('shows a phase-aware label when one is provided', () => {
    render(
      <StatusBar
        {...baseProps}
        appVersion="1.4.2"
        updateAvailableVersion="1.5.0"
        updateLabel="Restart to update"
        onUpdate={vi.fn()}
      />,
    );
    const chip = screen.getByTestId('statusbar-update');
    expect(chip.textContent).toContain('Restart to update');
    expect(chip.textContent).not.toContain('Update to v1.5.0');
  });

  it('disables the chip for an in-progress phase (no onUpdate)', () => {
    render(
      <StatusBar
        {...baseProps}
        appVersion="1.4.2"
        updateAvailableVersion="1.5.0"
        updateLabel="Downloading v1.5.0…"
      />,
    );
    const chip = screen.getByTestId('statusbar-update') as HTMLButtonElement;
    expect(chip.textContent).toContain('Downloading v1.5.0');
    expect(chip.disabled).toBe(true);
  });
});

// #603: the build badge moved off the page (where it covered page actions) to
// the status bar's right end, next to the version.
describe('StatusBar environment badge', () => {
  it('shows the badge after the version', () => {
    render(<StatusBar {...baseProps} appVersion="1.4.2" environmentTag="Preview" />);
    const badge = screen.getByTestId('statusbar-environment');
    expect(badge.textContent).toBe('Preview');
    const version = screen.getByTestId('statusbar-version');
    expect(version.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows no badge in production', () => {
    render(<StatusBar {...baseProps} appVersion="1.4.2" />);
    expect(screen.queryByTestId('statusbar-environment')).toBeNull();
  });
});
