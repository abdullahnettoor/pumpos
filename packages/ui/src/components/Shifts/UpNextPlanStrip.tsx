import React from 'react';
import { dispenserLabel } from '@pump/shared';
import { Button, Chip, Icon, Panel } from '../../pump-ds/index.js';
import type { ShiftPlanWithAssignments } from '../../services/cloud.js';

export interface UpNextPlanStripProps {
  plans: readonly ShiftPlanWithAssignments[] | undefined;
  canOpen: boolean;
  canPlan: boolean;
  skippingPlanId?: string | null;
  onOpenFromPlan: (plan: ShiftPlanWithAssignments) => void;
  onSkipPlan: (plan: ShiftPlanWithAssignments) => void;
  onViewRoster: () => void;
}

/**
 * Compact 1-click bridge rendered on the Live Shifts tab when upcoming
 * `PLANNED` shifts exist. Stations that do not use Shift Planning (or while
 * loading / on fetch error) render nothing — zero clutter and never blocks
 * ad-hoc shift opening.
 */
export const UpNextPlanStrip: React.FC<UpNextPlanStripProps> = ({
  plans,
  canOpen,
  canPlan,
  skippingPlanId = null,
  onOpenFromPlan,
  onSkipPlan,
  onViewRoster,
}) => {
  const upcoming = (plans ?? []).filter((p) => p.status === 'PLANNED').slice(0, 3);
  if (upcoming.length === 0) return null;

  return (
    <Panel className="mb-3 px-3.5 py-2.5" role="region" aria-label="Up next from plan">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Icon name="calendar" size="xs" className="text-ink-muted" aria-hidden="true" />
          <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-muted">
            Up next from plan
          </span>
          <Chip tone="neutral" size="sm">
            {upcoming.length}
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
                <span className="font-medium text-ink-strong">{plan.templateName}</span>
                <span className="font-mono text-[12px] tabular-nums text-ink-muted">
                  ({plan.startTime}–{plan.endTime})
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
      </div>
    </Panel>
  );
};
