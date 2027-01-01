import React, { useMemo } from 'react';
import {
  businessDayWindow,
  dashboardTimeline,
  deriveDuHandoverStatuses,
  groupEventPins,
  isHandoverDue,
  type TimelineTemplate,
} from '@pump/shared';
import { formatDayMonth } from '../../../utils/format.js';
import { Button } from '../../../pump-ds/index.js';
import {
  useDashboardSummary,
  useDayActivity,
  useShiftStatus,
  useShiftTemplates,
} from '../../../query/hooks.js';
import { DashboardCard } from '../frame/DashboardCard.js';
import { useCardEnabled, useDashboard } from '../frame/DashboardContext.js';
import { isDashboardEvent, toTimelineEvent, type PinTarget } from './timeline/activityPins.js';
import {
  buildBars,
  buildCarryBar,
  deriveCarryOver,
  clockLabel,
  minutesLate,
  money,
  openingChips,
  scheduledEndAt,
  scheduledStartAt,
  scheduleSegments,
  type ShiftBarInput,
} from './timeline/timelineModel.js';
import { TimelineStrip } from './timeline/TimelineStrip.js';
import { useTimelineCollapsed } from './timeline/useTimelineCollapsed.js';

type Row = Record<string, any>;

/** Drawers of the open shift whose handover is due (shared status). */
function handoversDue(
  shift: Row | null | undefined,
  now: number,
  timeZone: string,
  dayStartsAt: string,
  tpl?: TimelineTemplate,
): number | null {
  if (!shift) return null;
  const statuses = deriveDuHandoverStatuses(
    {
      openedAt: String(shift.openedAt),
      businessDate: shift.businessDate,
      scheduledStartTime: shift.scheduledStartTime ?? tpl?.startTime,
      scheduledEndTime: shift.scheduledEndTime ?? tpl?.endTime,
      staffAssignments: shift.staffAssignments ?? [],
      handovers: shift.handovers ?? [],
    },
    now,
    timeZone,
    dayStartsAt,
  );
  return statuses.filter((x) => x === 'due').length;
}

/** Compact Business Day timeline: shift bars, merged event pins, collapsible. */
export const TimelineCard: React.FC = () => {
  const {
    station,
    now: nowDate,
    businessDate,
    entryDate,
    timeZone,
    dayStartsAt,
    onNavigate,
  } = useDashboard();
  const now = nowDate.getTime();
  const enabled = useCardEnabled('timeline');
  const status = useDashboardSummary(station.id, { enabled });
  const shiftStatus = useShiftStatus(station.id, { enabled });
  const templates = useShiftTemplates({ enabled });
  const activity = useDayActivity(station.id, businessDate, { enabled, entryDate });
  const [collapsed, toggle] = useTimelineCollapsed();

  const model = useMemo(() => {
    if (!status.data || !templates.data) return null;
    const day = status.data.today?.shifts ?? [];
    const templateList: TimelineTemplate[] = templates.data;
    const tplById = new Map(templateList.map((t) => [t.id, t]));
    const active: Row[] = shiftStatus.data?.activeShifts ?? status.data.activeShifts ?? [];
    const activeById = new Map(active.map((shift) => [shift.id, shift]));
    const { from: dayStartAt } = businessDayWindow(businessDate, { timeZone, dayStartsAt });
    const carryOvers = active.flatMap((shift) => {
      const carry = deriveCarryOver({ active: shift, lastShift: null, businessDate, dayStartAt });
      const tpl = tplById.get(shift.shiftTemplateId);
      return carry
        ? [
            {
              id: shift.id as string,
              carry,
              late: isHandoverDue(
                String(carry.openedAt),
                now,
                shift.scheduledEndTime ?? tpl?.endTime,
                timeZone,
                {
                  scheduledStart: shift.scheduledStartTime ?? tpl?.startTime,
                  businessDate: carry.businessDate,
                  dayStartsAt,
                },
              ),
            },
          ]
        : [];
    });
    if (carryOvers.length === 0) {
      const carry = deriveCarryOver({
        active: null,
        lastShift: status.data.lastShift,
        businessDate,
        dayStartAt,
      });
      if (carry) carryOvers.push({ id: 'carry-over', carry, late: false });
    }
    const timeline = dashboardTimeline({
      carryOver: carryOvers[0]?.carry,
      now: new Date(now),
      shifts: day.map((s) => ({
        shiftTemplateId: s.shiftTemplateId,
        openedAt: s.openedAt,
        closedAt: s.closedAt ?? null,
      })),
      templates: templateList,
      timeZone,
      dayStartsAt,
    });
    const inputs: ShiftBarInput[] = [...day]
      .sort((x, y) => Date.parse(x.openedAt) - Date.parse(y.openedAt))
      .map((s, i) => {
        const tpl = tplById.get(s.shiftTemplateId);
        const running = activeById.get(s.id);
        return {
          id: s.id,
          name: tpl?.name ?? 'Shift',
          sequence: i + 1,
          openedAt: s.openedAt,
          closedAt: s.closedAt ?? null,
          total: s.closedAt ? (s.totalFuelSalesValue ?? null) : null,
          variance: s.closedAt ? (s.cashVariance ?? null) : null,
          scheduledEndAt: scheduledEndAt(tpl, timeline, dayStartsAt),
          scheduledStartAt: scheduledStartAt(tpl, timeline, dayStartsAt),
          late:
            !s.closedAt &&
            isHandoverDue(
              String(s.openedAt),
              now,
              running?.scheduledEndTime ?? tpl?.endTime,
              timeZone,
              {
                scheduledStart: running?.scheduledStartTime ?? tpl?.startTime,
                businessDate: running?.businessDate ?? businessDate,
                dayStartsAt,
              },
            ),
          handoversDue: handoversDue(running, now, timeZone, dayStartsAt, tpl),
        };
      });
    const segments = scheduleSegments(templateList, timeline, dayStartsAt);
    return { timeline, inputs, segments, carryOvers };
  }, [status.data, templates.data, shiftStatus.data, timeZone, dayStartsAt, businessDate, now]);

  const events = useMemo(
    () =>
      (activity.data?.items ?? [])
        .filter((g) => isDashboardEvent(g.primary.eventType))
        .map(toTimelineEvent),
    [activity.data],
  );
  const pins = useMemo(() => groupEventPins(events), [events]);

  if (!enabled) return null;
  // Visibility depends on the shifts and templates only, so a hidden strip
  // stays hidden even when the activity feed failed.
  if (model && !model.timeline.visible) return null;

  const open = (t: PinTarget) => onNavigate(t.path, t.intent);
  const bars = model
    ? [
        ...model.carryOvers.map(({ id, carry, late }) => ({
          ...buildCarryBar(carry, model.timeline, now, timeZone, late),
          id,
        })),
        ...buildBars(model.inputs, model.timeline, now, timeZone),
      ]
    : [];
  const chips = model ? openingChips(model.inputs, model.timeline, timeZone) : [];
  const alerts = events.filter((e) => e.tone === 'danger').length;
  const lastClosed = model?.inputs.filter((i) => i.closedAt).at(-1);
  const live = model?.inputs.filter((i) => !i.closedAt) ?? [];
  const toggleButton = (
    <Button
      variant="ghost"
      size="xs"
      className="ml-auto"
      onClick={toggle}
      aria-expanded={!collapsed}
    >
      {collapsed ? 'Show timeline ▾' : 'Collapse ▴'}
    </Button>
  );

  return (
    <DashboardCard
      card="timeline"
      title="Timeline"
      query={[status, templates, activity]}
      placeholderHeight={80}
    >
      {model &&
        (collapsed ? (
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[12px] text-ink-muted">
            <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-muted">
              Today
            </span>
            <span data-testid="timeline-summary" className="contents">
              {model.carryOvers.map(({ id, carry, late }) => (
                <span key={id}>
                  Shift {carry.sequence} from {formatDayMonth(carry.businessDate)}{' '}
                  {carry.closedAt
                    ? `closed ${clockLabel(Date.parse(String(carry.closedAt)), timeZone)}`
                    : late
                      ? 'past scheduled end'
                      : 'live'}
                </span>
              ))}
              {lastClosed && (
                <span>
                  Shift {lastClosed.sequence} closed{' '}
                  {clockLabel(Date.parse(lastClosed.closedAt!), timeZone)}
                  {lastClosed.total != null && (
                    <>
                      {' · '}
                      <b className="font-mono font-medium text-ink-strong">
                        {money(lastClosed.total)}
                      </b>
                    </>
                  )}
                </span>
              )}
              {live.map((shift) =>
                shift.late ? (
                  <span key={shift.id}>
                    Shift {shift.sequence} <b className="text-warning-fg">past scheduled end</b>
                  </span>
                ) : (
                  <span key={shift.id}>
                    Shift {shift.sequence} live since{' '}
                    {clockLabel(Date.parse(shift.openedAt), timeZone)}
                    {minutesLate(shift) != null && ` · opened ${minutesLate(shift)}m late`}
                  </span>
                ),
              )}
              {model.timeline.nextWindow && (
                <span>
                  Shift {model.inputs.length + 1} scheduled{' '}
                  {clockLabel(model.timeline.nextWindow.startAt, timeZone)}
                </span>
              )}
              <span>
                {events.length} event{events.length === 1 ? '' : 's'}
                {alerts > 0 && (
                  <>
                    {' · '}
                    <b className="text-danger-fg">
                      {alerts} alert{alerts === 1 ? '' : 's'}
                    </b>
                  </>
                )}
              </span>
            </span>
            {toggleButton}
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2.5">
              <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-muted">
                Today
              </span>
              <span className="text-[12px] text-ink-muted">
                {clockLabel(model.timeline.dayStartAt, timeZone)} →{' '}
                {clockLabel(model.timeline.dayEndAt, timeZone)}
              </span>
              {toggleButton}
            </div>
            <TimelineStrip
              timeline={model.timeline}
              bars={bars}
              chips={chips}
              segments={model.segments}
              pins={pins}
              now={now}
              timeZone={timeZone}
              onOpen={open}
            />
          </>
        ))}
    </DashboardCard>
  );
};
