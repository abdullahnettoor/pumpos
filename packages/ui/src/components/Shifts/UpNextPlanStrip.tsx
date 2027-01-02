import React from 'react';
import { dispenserLabel } from '@pump/shared';
import { Button, Chip, Icon, Panel, formatTimeRange12h } from '../../pump-ds/index.js';
import type { ShiftPlanWithAssignments } from '../../services/cloud.js';
import { formatShortDay } from '../../utils/format.js';

export interface UpNextPlanStripProps {
  plans: readonly ShiftPlanWithAssignments[] | undefined;
  /** Station's current Business Date (`YYYY-MM-DD`). When provided, fallback plans for a later date display their date explicitly. */
  currentBusinessDate?: string;
  isError?: boolean;
  onRetry?: () => void;
  canOpen: boolean;
  canPlan: boolean;
  skippingPlanId?: string | null;
  onOpenFromPlan: (plan: ShiftPlanWithAssignments) => void;
  onSkipPlan: (plan: ShiftPlanWithAssignments) => void;
  onViewRoster: () => void;
}

const MAX_VISIBLE_PLANS = 3;

/**
 * Compact 1-click bridge rendered on the Live Shifts tab when upcoming
 * `PLANNED` shifts exist. Returns `null` while loading or when no planned
 * shifts exist (zero visual clutter). On query error, shows a compact inline
 * retry row without blocking ad-hoc shift opening.
 */
export const UpNextPlanStrip: React.FC<UpNextPlanStripProps> = ({
  plans,
  currentBusinessDate,
  isError = false,
  onRetry,
  canOpen,
  canPlan,
  skippingPlanId = null,
  onOpenFromPlan,
  onSkipPlan,
  onViewRoster,
}) => {
  if (isError) {
    return (
      <div
        role="alert"
        className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-card border border-border-soft bg-surface-alt px-3 py-2 text-[12px] text-ink-muted"
      >
        <span>Couldn&apos;t load upcoming shift plans{onRetry ? ' ·' : ''}</span>
        {onRetry && (
          <Button variant="secondary" size="xs" onClick={onRetry}>
            Retry
          </Button>
        )}
      </div>
    );
  }

  const allPlanned = (plans ?? []).filter((p) => p.status === 'PLANNED');
  if (allPlanned.length === 0) return null;
  const upcoming = allPlanned.slice(0, MAX_VISIBLE_PLANS);
  const remainingCount = allPlanned.length - upcoming.length;
  const allFuture =
    currentBusinessDate !== undefined &&
    allPlanned.every((p) => p.businessDate !== currentBusinessDate);
  const headingLabel = allFuture
    ? `Up next from plan · ${formatShortDay(allPlanned[0].businessDate)}`
    : 'Up next from plan';

  return (
    <Panel className="mb-3 px-3.5 py-2.5" role="region" aria-label="Up next from plan">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Icon name="calendar" size="xs" className="text-ink-muted" aria-hidden="true" />
          <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-muted">
            {headingLabel}
          </span>
          <Chip tone="neutral" size="sm">
            {allPlanned.length}
          </Chip>
        </div>
        <Button variant="ghost" size="xs" onClick={onViewRoster}>
          View roster
        </Button>
      </div>
      <div className="flex flex-col gap-1.5">
        {upcoming.map((plan) => {
          const duCodes = plan.assignments
            .map((a) => dispenserLabel({ duCode: a.duCode, duName: a.duName }) ?? a.duCode)
            .filter(Boolean)
            .join(', ');
          const names = [...new Set(plan.assignments.map((a) => a.userName).filter(Boolean))].join(
            ', ',
          );
          const isSkipping = skippingPlanId === plan.id;

          return (
            <div
              key={plan.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border-soft bg-surface-alt px-2.5 py-1.5"
            >
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                {currentBusinessDate !== undefined && plan.businessDate !== currentBusinessDate && (
                  <Chip tone="info" size="sm">
                    {formatShortDay(plan.businessDate)}
                  </Chip>
                )}
                <span className="font-medium text-ink-strong">{plan.templateName}</span>
                <span className="font-mono text-[12px] tabular-nums text-ink-muted">
                  ({formatTimeRange12h(plan.startTime, plan.endTime)})
                </span>
                <span className="text-ink-faint">·</span>
                <span className="font-mono text-[12px] text-ink-strong">{duCodes}</span>
                <span className="text-ink-faint">·</span>
                <span className="text-[12px] text-ink-muted">{names}</span>
              </div>
              {(canPlan || canOpen) && (
                <div className="flex items-center gap-1.5">
                  {canPlan && (
                    <Button
                      variant="ghost"
                      size="xs"
                      loading={isSkipping}
                      disabled={isSkipping}
                      onClick={() => onSkipPlan(plan)}
                    >
                      Skip
                    </Button>
                  )}
                  {canOpen && (
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={isSkipping}
                      onClick={() => onOpenFromPlan(plan)}
                    >
                      Open shift
                    </Button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {remainingCount > 0 && (
          <div className="flex justify-end pt-0.5">
            <Button variant="ghost" size="xs" onClick={onViewRoster}>
              +{remainingCount} more
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
};
