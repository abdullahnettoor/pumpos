import React from 'react';
import { formatCalendarDate } from '@pump/shared';
import { SectionLabel } from '../../ui/index.js';
import { useMyUpcomingPlans, type UpcomingShiftPlan } from './useMyUpcomingPlans.js';

const MAX_UPCOMING_SHIFTS = 5;

/** Format `HH:MM` or `HH:MM:SS` database time strings as `HH:MM`. */
function shortTime(value: string): string {
  const [hh, mm] = value.split(':');
  return hh && mm ? `${hh.padStart(2, '0')}:${mm.padStart(2, '0')}` : value;
}

/** Compact read-only row label for a planned shift's assigned Dispensers. */
function formatDispensers(plan: UpcomingShiftPlan): string {
  return plan.dus.map((du) => du.duCode || du.duName).join(', ');
}

interface ViewProps {
  plans: readonly UpcomingShiftPlan[] | undefined;
  isLoading: boolean;
  isError: boolean;
}

/**
 * Presentational view for the "Your upcoming shifts" card:
 * - Zero clutter while loading or when there are no planned duties.
 * - Fails gracefully on error without pretending "No shifts".
 * - Shows up to 5 upcoming duties with Business Date, template + time window,
 *   Dispenser codes, and Station name only when duties span multiple stations.
 */
export const UpcomingShiftsCardView: React.FC<ViewProps> = ({ plans, isLoading, isError }) => {
  if (isLoading) return null;

  if (!plans || plans.length === 0) {
    if (!isError) return null;
    return (
      <section aria-label="Your upcoming shifts">
        <SectionLabel>Your upcoming shifts</SectionLabel>
        <p className="mx-3 rounded-[14px] border border-bad-line bg-bad-soft px-3 py-2.5 text-xs text-bad-fg">
          Could not load your upcoming shifts.
        </p>
      </section>
    );
  }

  const visible = plans.slice(0, MAX_UPCOMING_SHIFTS);
  const showStation = new Set(plans.map((p) => p.stationId)).size > 1;

  return (
    <section aria-label="Your upcoming shifts">
      <SectionLabel>Your upcoming shifts</SectionLabel>
      <ul className="mx-3 divide-y divide-line rounded-[14px] border border-line bg-card">
        {visible.map((plan) => (
          <li key={plan.planId} className="px-3.5 py-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-bold text-text-high">
                {formatCalendarDate(plan.businessDate)}
              </span>
              <span className="num flex-shrink-0 text-xs text-text-muted">
                {shortTime(plan.startTime)}–{shortTime(plan.endTime)}
              </span>
            </div>
            <div className="mt-0.5 flex items-baseline justify-between gap-2 text-xs text-text-muted">
              <span className="min-w-0 truncate">{plan.templateName}</span>
              <span className="num flex-shrink-0 text-text-default">{formatDispensers(plan)}</span>
            </div>
            {showStation && (
              <p className="mt-0.5 truncate text-xs text-text-faint">{plan.stationName}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};

/**
 * Self-scoped "Your upcoming shifts" card for Mobile Home (`GET /shifts/my-upcoming-plans`).
 * Hidden when the signed-in user has no planned duties.
 */
export const UpcomingShiftsCard: React.FC = () => {
  const { data, isLoading, isError } = useMyUpcomingPlans();
  return <UpcomingShiftsCardView plans={data} isLoading={isLoading} isError={isError} />;
};
