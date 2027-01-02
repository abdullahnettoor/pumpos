import React from 'react';
import { dispenserLabel, formatCalendarDate, type UserUpcomingPlan } from '@pump/shared';
import { formatTimeRange12h, useMyUpcomingPlans } from '@pump/ui';
import { ListGroup, SectionLabel, StateCard } from '../../ui/index.js';

const MAX_UPCOMING_SHIFTS = 5;

/** Format `HH:MM` or `HH:MM:SS` database time strings using the shared 12-hour range helper. */
function formatWindow(startTime: string, endTime: string): string {
  const hhmm = (v: string) => (v.length >= 5 ? v.slice(0, 5) : v);
  return formatTimeRange12h(hhmm(startTime), hhmm(endTime));
}

/** Compact read-only row label for a planned shift's assigned Dispensers. */
function formatDispensers(plan: UserUpcomingPlan): string {
  return plan.dus
    .map((du) => dispenserLabel({ duCode: du.duCode, duName: du.duName }) ?? du.duCode ?? du.duName)
    .filter(Boolean)
    .join(', ');
}

interface ViewProps {
  plans: readonly UserUpcomingPlan[] | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry?: () => void;
}

/**
 * Presentational view for the "Your upcoming shifts" card:
 * - Zero clutter while loading or when there are no planned duties.
 * - Fails gracefully with Retry on error without pretending "No shifts".
 * - Shows up to 5 upcoming duties with Business Date, template + 12h time window,
 *   Dispenser codes, and Station name only when duties span multiple stations.
 */
export const UpcomingShiftsCardView: React.FC<ViewProps> = ({
  plans,
  isLoading,
  isError,
  onRetry,
}) => {
  if (isLoading) return null;

  if (!plans || plans.length === 0) {
    if (!isError) return null;
    return (
      <section aria-label="Your upcoming shifts">
        <SectionLabel>Your upcoming shifts</SectionLabel>
        <StateCard kind="error" onRetry={onRetry} className="px-3 py-2.5">
          Could not load your upcoming shifts.
        </StateCard>
      </section>
    );
  }

  const visible = plans.slice(0, MAX_UPCOMING_SHIFTS);
  const showStation = new Set(plans.map((p) => p.stationId)).size > 1;

  return (
    <section aria-label="Your upcoming shifts">
      <SectionLabel>Your upcoming shifts</SectionLabel>
      <ListGroup>
        {visible.map((plan) => (
          <div key={plan.planId} role="listitem" className="px-3.5 py-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-bold text-text-high">
                {formatCalendarDate(plan.businessDate)}
              </span>
              <span className="num flex-shrink-0 text-xs text-text-muted">
                {formatWindow(plan.startTime, plan.endTime)}
              </span>
            </div>
            <div className="mt-0.5 flex items-baseline justify-between gap-2 text-xs text-text-muted">
              <span className="min-w-0 truncate">{plan.templateName}</span>
              <span className="num flex-shrink-0 text-text-default">{formatDispensers(plan)}</span>
            </div>
            {showStation && (
              <p className="mt-0.5 truncate text-xs text-text-faint">{plan.stationName}</p>
            )}
          </div>
        ))}
      </ListGroup>
    </section>
  );
};

/**
 * Self-scoped "Your upcoming shifts" card for Mobile Home and AttendantScreen
 * (`GET /shifts/my-upcoming-plans`). Hidden when the user has no planned duties.
 */
export const UpcomingShiftsCard: React.FC = () => {
  const { data, isLoading, isError, refetch } = useMyUpcomingPlans();
  return (
    <UpcomingShiftsCardView
      plans={data}
      isLoading={isLoading}
      isError={isError}
      onRetry={() => void refetch()}
    />
  );
};
