import React, { useState } from 'react';
import type { Station } from '@pump/shared';
import { Select } from '@pump/ui';
import { businessDateLabel } from '../lib/dates.js';
import type { ShiftHistoryRow } from '../lib/shifts/history.js';
import { useNav } from '../shell/nav.js';
import { Note, SectionLabel } from '../ui/index.js';
import { LiveShiftCard } from './shifts/LiveShiftCard.js';
import { ShiftHistory } from './shifts/ShiftHistory.js';
import { useShiftsData } from './shifts/useShiftsData.js';
import { ShiftSummaryPage } from './ShiftSummaryPage.js';

interface Props {
  station: Station;
}

/** Business days of history shown before "Show older days". */
const DAYS_PER_PAGE = 10;

/** One sentence naming every Past Open Business Day, oldest first. */
function pastOpenMessage(dates: readonly string[]): string {
  const labels = dates.map(businessDateLabel).join(', ');
  return dates.length === 1
    ? `Business day ${labels} still open. Close it on desktop.`
    : `Business days ${labels} still open. Close them on desktop.`;
}

/**
 * The Shifts tab, view-only: the running Shift, then closed Shifts from today's
 * Business Date (plus the live Shift's Business Day if it is an earlier unclosed
 * day). Earlier days stay collapsed behind "Previous days" and page back in
 * batches of 10 via "Show older days".
 */
export const ShiftsScreen: React.FC<Props> = ({ station }) => {
  const nav = useNav();
  const m = useShiftsData(station);
  const [olderVisible, setOlderVisible] = useState(0);
  const [selectedShiftId, setSelectedShiftId] = useState<string>();
  const live = m.liveShifts.find((shift) => shift.id === selectedShiftId) ?? m.liveShifts[0];

  const open = (row: ShiftHistoryRow) =>
    nav.push(
      <ShiftSummaryPage station={station} shiftId={row.shiftId} initial={row.summary} />,
      `shift:${row.shiftId}`,
    );

  const activeDates = new Set<string>([
    m.today,
    ...m.liveShifts.flatMap((shift) => (shift.businessDate ? [shift.businessDate] : [])),
  ]);
  const currentDays = m.history.filter((d) => activeDates.has(d.businessDate));
  const olderDays = m.history.filter((d) => !activeDates.has(d.businessDate));
  const shownDays =
    olderVisible > 0 ? [...currentDays, ...olderDays.slice(0, olderVisible)] : currentDays;
  const hasCollapsedOlder = olderDays.length > olderVisible || m.hasMoreHistory;

  // Reveal the next batch of earlier days; when they are not loaded yet, page further back.
  const showOlder = () => {
    const next = olderVisible + DAYS_PER_PAGE;
    setOlderVisible(next);
    if (m.hasMoreHistory && olderDays.length < next) void m.loadMoreHistory();
  };

  return (
    <div className="pb-2">
      {m.staleOpenDates.length > 0 && (
        <p
          role="status"
          className="mx-3 mb-1 rounded-[14px] border border-warn-line bg-warn-soft px-3.5 py-3 text-xs font-semibold text-warn-fg"
        >
          {pastOpenMessage(m.staleOpenDates)}
        </p>
      )}

      <SectionLabel right={live ? `Opened by ${live.openedBy}` : undefined}>
        Live shift
      </SectionLabel>
      {m.liveShifts.length > 1 && (
        <div className="mx-3 mb-2">
          <Select
            aria-label="Open shifts"
            value={live.id}
            onChange={(e) => setSelectedShiftId(e.target.value)}
          >
            {m.liveShifts.map((shift) => (
              <option key={shift.id} value={shift.id}>
                {shift.selectionLabel}
              </option>
            ))}
          </Select>
        </div>
      )}
      {live ? (
        <LiveShiftCard shift={live} />
      ) : (
        <Note>{m.statusLoading ? 'Checking shift…' : 'No open shift right now.'}</Note>
      )}

      {m.historyLoading && <Note>Loading closed shifts…</Note>}
      {m.historyError && <Note>Could not load closed shifts.</Note>}
      {!m.historyLoading && !m.historyError && m.history.length === 0 && (
        <>
          <SectionLabel>Closed shifts</SectionLabel>
          <Note>No closed shifts yet.</Note>
        </>
      )}
      <ShiftHistory days={shownDays} onOpen={open} />
      {!m.historyLoading && !m.historyError && hasCollapsedOlder && (
        <div className="px-3 pt-3">
          <button
            type="button"
            disabled={m.loadingMore}
            onClick={showOlder}
            className="h-10 w-full rounded-[13px] border border-line bg-card text-[13px] font-bold text-text-high disabled:opacity-60"
          >
            {m.loadingMore ? 'Loading…' : olderVisible === 0 ? 'Previous days' : 'Show older days'}
          </button>
        </div>
      )}
    </div>
  );
};
