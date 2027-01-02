import React, { useMemo, useRef, useState } from 'react';
import { dispenserLabel, shiftBusinessDate, type ShiftPlanConflictWarning } from '@pump/shared';
import {
  Button,
  DataSection,
  Dot,
  EmptyState,
  Icon,
  Panel,
  STATUS_MAP,
  SectionHeader,
  SegmentedControl,
  formatTimeRange12h,
} from '../../pump-ds/index.js';
import { Banner } from '../primitives/Banner.js';
import { Tooltip } from '../primitives/Tooltip.js';
import { useToast } from '../primitives/ToastProvider.js';
import {
  useCopyShiftPlansMutation,
  useDispensers,
  usePaymentTerminals,
  useShiftPlans,
  useUsers,
} from '../../query/hooks.js';
import {
  officeSubmitKeys,
  sendKeyed,
  type SubmitKeySession,
} from '../../office-records/submitKeys.js';
import type { ShiftPlanWithAssignments } from '../../services/cloud.js';
import { formatDateSpan, formatShortDay } from '../../utils/format.js';
import {
  ShiftPlanDrawer,
  type ShiftPlanDispenserOption,
  type ShiftPlanStaffOption,
  type ShiftPlanTerminalOption,
} from './ShiftPlanDrawer.js';
import {
  assignDayLanes,
  buildConflictLookup,
  computeAttendantDayLoad,
  describeConflict,
  filterActiveByFlag,
  filterActiveDispensers,
  formatCopyToastMessage,
  groupConflictsByPlan,
  initialsOf,
  planPumpStatus,
  timelineTicks,
  weekDatesFor,
} from './shiftPlanningModel.js';

type ScopeView = 'day' | 'week';

export interface ShiftPlanningTabProps {
  stationId: string;
  currentBusinessDate: string;
  dayStartsAt: string;
  canPlan: boolean;
  canOpen: boolean;
  onOpenFromPlan?: (plan: ShiftPlanWithAssignments) => void;
}

/**
 * Helper wrappers so computed timeline bar positions/heights are forwarded as
 * variable `style={style}` props rather than inline JSX object literals.
 */
const GanttBarButton: React.FC<{
  style: React.CSSProperties;
  children: React.ReactNode;
  onClick: () => void;
  className: string;
  'aria-label': string;
}> = ({ style, children, onClick, className, 'aria-label': ariaLabel }) => (
  <button
    type="button"
    onClick={onClick}
    style={style}
    className={className}
    aria-label={ariaLabel}
  >
    {children}
  </button>
);

const DuTrackRow: React.FC<{
  style: React.CSSProperties;
  'data-testid': string;
  children: React.ReactNode;
}> = ({ style, 'data-testid': testId, children }) => (
  <div
    data-testid={testId}
    style={style}
    className="grid min-w-[720px] grid-cols-[136px_1fr] border-b border-border-soft last:border-b-0"
  >
    {children}
  </div>
);

const AxisTick: React.FC<{ style: React.CSSProperties; label: string }> = ({ style, label }) => (
  <div
    style={style}
    className="absolute inset-x-0 pr-2 pt-1 text-right font-mono text-[12px] leading-none tabular-nums text-ink-muted"
  >
    {label}
  </div>
);

function planSurfaceClass(
  status: ShiftPlanWithAssignments['status'],
  hasConflict: boolean,
): string {
  if (hasConflict) {
    return 'border-warning-fg/60 bg-warning-bg text-ink-strong hover:border-warning-fg';
  }
  if (status === 'OPENED') {
    return 'border-success-fg/50 bg-success-bg text-ink-strong hover:border-success-fg';
  }
  if (status === 'SKIPPED') {
    return 'border-border-soft bg-surface-alt text-ink-muted opacity-70 hover:border-border-strong';
  }
  return 'border-border-strong bg-surface text-ink-strong hover:border-brand';
}

function splitShortDay(iso: string): { weekday: string; dayMonth: string } {
  const formatted = formatShortDay(iso); // e.g. "Thu 8 Oct"
  const idx = formatted.indexOf(' ');
  if (idx === -1) return { weekday: formatted, dayMonth: '' };
  return { weekday: formatted.slice(0, idx), dayMonth: formatted.slice(idx + 1) };
}

interface DayGanttViewProps {
  selectedDate: string;
  dayStartsAt: string;
  ticks: string[];
  dispensers: readonly ShiftPlanDispenserOption[];
  dayPlans: readonly ShiftPlanWithAssignments[];
  conflictsByPlan: ReadonlyMap<string, readonly ShiftPlanConflictWarning[]>;
  conflictLookup: ReturnType<typeof buildConflictLookup>;
  canPlan: boolean;
  onSelectPlan: (plan: ShiftPlanWithAssignments) => void;
  onCreatePlan: (defaults?: { date?: string; duId?: string }) => void;
}

const DayGanttView: React.FC<DayGanttViewProps> = ({
  selectedDate,
  dayStartsAt,
  ticks,
  dispensers,
  dayPlans,
  conflictsByPlan,
  conflictLookup,
  canPlan,
  onSelectPlan,
  onCreatePlan,
}) => {
  const attendantLoad = useMemo(
    () => computeAttendantDayLoad(dayPlans, conflictsByPlan),
    [dayPlans, conflictsByPlan],
  );

  // Also include any dispensers present on loaded plans (e.g. inactive DU on an old plan).
  const displayDispensers = useMemo(() => {
    const byId = new Map<string, ShiftPlanDispenserOption>();
    for (const du of dispensers) byId.set(du.id, du);
    for (const p of dayPlans) {
      for (const a of p.assignments) {
        if (!byId.has(a.duId)) {
          byId.set(a.duId, { id: a.duId, code: a.duCode, name: a.duName });
        }
      }
    }
    return [...byId.values()];
  }, [dispensers, dayPlans]);

  if (displayDispensers.length === 0) {
    return (
      <Panel flush className="p-6">
        <EmptyState
          icon={<Icon name="dispenser" size="md" />}
          title="No dispensers configured"
          description="Add active Dispensers in Station setup before building a shift roster."
        />
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-4" data-testid="planning-day-view">
      <Panel flush className="overflow-x-auto">
        {/* Time axis header */}
        <div className="grid min-w-[720px] grid-cols-[136px_1fr] border-b border-border-soft bg-surface-alt">
          <div className="flex items-center px-3 py-2 text-[12px] font-semibold uppercase tracking-wide text-ink-faint">
            Dispenser
          </div>
          <div className="flex justify-between px-2 py-2 font-mono text-[12px] tabular-nums text-ink-muted">
            {ticks.map((tick, i) => (
              <span key={`${tick}-${i}`}>{tick}</span>
            ))}
          </div>
        </div>

        {/* One proportional 24h horizontal track per Dispenser */}
        {displayDispensers.map((du) => {
          const duLabel =
            dispenserLabel({ duCode: du.code, duName: du.name }) ?? du.code ?? du.name ?? '';
          const duPlans = dayPlans.filter((plan) => plan.assignments.some((a) => a.duId === du.id));
          // Reuse connected-cluster lane splitting so overlapping plans on the same DU
          // sit in separate vertical sub-lanes instead of hiding behind one another.
          const laidOut = assignDayLanes(duPlans, dayStartsAt);
          const maxLanes = laidOut.reduce((max, item) => Math.max(max, item.totalLanes), 1);
          const rowStyle: React.CSSProperties = {
            minHeight: `${maxLanes > 1 ? maxLanes * 64 : 72}px`,
          };

          return (
            <DuTrackRow key={du.id} data-testid={`du-track-${duLabel}`} style={rowStyle}>
              <div className="flex flex-col justify-center border-r border-border-soft px-3 py-3">
                <span className="font-mono text-[13px] font-medium text-ink-strong">{duLabel}</span>
                {du.name && du.code && du.name !== du.code && (
                  <span className="truncate text-[12px] text-ink-muted">{du.name}</span>
                )}
              </div>
              <div className="relative bg-canvas/40 px-1 py-2">
                {/* 4-hour vertical guide lines */}
                <div className="pointer-events-none absolute inset-0 grid grid-cols-6">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <div key={idx} className="border-r border-border-soft/70 last:border-r-0" />
                  ))}
                </div>

                {laidOut.length === 0 && canPlan && (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <button
                      type="button"
                      onClick={() => onCreatePlan({ date: selectedDate, duId: du.id })}
                      className="rounded-button border border-dashed border-border-soft px-2.5 py-1 text-[12px] text-ink-faint transition-colors hover:border-border-strong hover:bg-surface hover:text-ink-muted"
                    >
                      + Plan {duLabel}
                    </button>
                  </div>
                )}

                {laidOut.map(({ plan, topPct: leftPct, heightPct: widthPct, lane, totalLanes }) => {
                  const assignment = plan.assignments.find((a) => a.duId === du.id)!;
                  const duTerminals = plan.terminalLinks
                    .filter((t) => t.duId === du.id)
                    .map((t) => t.terminalLabel);
                  const sharedCount = plan.terminalLinks.filter((t) => t.duId === null).length;
                  const termIds = new Set(
                    plan.terminalLinks
                      .filter((t) => t.duId === du.id || t.duId === null)
                      .map((t) => t.terminalId),
                  );
                  const relevantConflicts = (conflictsByPlan.get(plan.id) ?? []).filter(
                    (c) =>
                      (c.resourceType === 'DU' && c.resourceId === du.id) ||
                      (c.resourceType === 'ATTENDANT' && c.resourceId === assignment.userId) ||
                      (c.resourceType === 'TERMINAL' && termIds.has(c.resourceId)),
                  );
                  const hasConflict = relevantConflicts.length > 0;
                  const rangeLabel = formatTimeRange12h(plan.startTime, plan.endTime);
                  const barStyle: React.CSSProperties = {
                    left: `calc(${leftPct}% + 3px)`,
                    width: `calc(${widthPct}% - 6px)`,
                    top: totalLanes > 1 ? `calc(${(lane / totalLanes) * 100}% + 4px)` : '8px',
                    height:
                      totalLanes > 1 ? `calc(${100 / totalLanes}% - 8px)` : 'calc(100% - 16px)',
                  };
                  const tooltipText = hasConflict
                    ? relevantConflicts.map((c) => describeConflict(c, conflictLookup)).join('\n')
                    : `${plan.templateName} (${rangeLabel}) · ${assignment.userName}`;

                  return (
                    <Tooltip key={`${plan.id}-${du.id}`} content={tooltipText}>
                      <GanttBarButton
                        style={barStyle}
                        onClick={() => onSelectPlan(plan)}
                        aria-label={`${plan.templateName} ${rangeLabel}, ${duLabel}, ${assignment.userName}${hasConflict ? ', overlap warning' : ''}`}
                        className={`absolute flex cursor-pointer flex-col justify-between overflow-hidden rounded-card border px-2.5 py-1.5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand ${planSurfaceClass(plan.status, hasConflict)}`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate text-[13px] font-medium">
                            {assignment.userName}
                          </span>
                          {hasConflict ? (
                            <Icon
                              name="alert-triangle"
                              size="xs"
                              className="shrink-0 text-warning-fg"
                              aria-label="Overlap warning"
                            />
                          ) : (
                            <Dot size="sm" tone={STATUS_MAP[planPumpStatus(plan.status)].tone} />
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2 truncate text-[12px] text-ink-muted">
                          <span className="truncate tabular-nums">
                            {plan.templateName} · {rangeLabel}
                          </span>
                          {(duTerminals.length > 0 || sharedCount > 0) && (
                            <span className="shrink-0 font-mono">
                              {duTerminals.join(', ')}
                              {duTerminals.length > 0 && sharedCount > 0 ? ' · ' : ''}
                              {sharedCount > 0 ? `+${sharedCount} shared` : ''}
                            </span>
                          )}
                        </div>
                      </GanttBarButton>
                    </Tooltip>
                  );
                })}
              </div>
            </DuTrackRow>
          );
        })}
      </Panel>

      {/* Attendant hours strip */}
      <div className="flex flex-col gap-2" data-testid="attendant-hours-strip">
        <SectionHeader title={`Attendant hours · ${formatShortDay(selectedDate)}`} />
        {attendantLoad.length === 0 ? (
          <Panel flush className="px-3.5 py-3 text-[12px] text-ink-muted">
            No shifts planned for {formatShortDay(selectedDate)}.
          </Panel>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {attendantLoad.map((u) => (
              <Panel
                key={u.userId}
                flush
                className={u.hasConflict ? 'border-warning-fg/60 bg-warning-bg/50 p-2.5' : 'p-2.5'}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[13px] font-medium text-ink-strong">
                    {u.userName}
                  </span>
                  {u.hasConflict && (
                    <Icon
                      name="alert-triangle"
                      size="xs"
                      className="shrink-0 text-warning-fg"
                      aria-label="Overlap warning"
                    />
                  )}
                </div>
                <div className="mt-1 font-mono text-[12px] tabular-nums text-ink-muted">
                  {u.hours}h · {u.shifts} shift{u.shifts === 1 ? '' : 's'}
                </div>
              </Panel>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

interface Week24hGridViewProps {
  weekDates: string[];
  dayStartsAt: string;
  ticks: string[];
  plans: readonly ShiftPlanWithAssignments[];
  conflictsByPlan: ReadonlyMap<string, readonly ShiftPlanConflictWarning[]>;
  conflictLookup: ReturnType<typeof buildConflictLookup>;
  canPlan: boolean;
  onSelectPlan: (plan: ShiftPlanWithAssignments) => void;
  onCreatePlan: (defaults?: { date?: string }) => void;
  onJumpToDay: (date: string) => void;
}

const Week24hGridView: React.FC<Week24hGridViewProps> = ({
  weekDates,
  dayStartsAt,
  ticks,
  plans,
  conflictsByPlan,
  conflictLookup,
  canPlan,
  onSelectPlan,
  onCreatePlan,
  onJumpToDay,
}) => {
  return (
    <Panel flush className="overflow-x-auto" data-testid="planning-week-view">
      {/* Day column headers */}
      <div className="grid min-w-[1060px] grid-cols-[58px_repeat(7,minmax(140px,1fr))] border-b border-border-soft bg-surface-alt">
        <div className="flex items-end justify-end px-2 py-2 text-[12px] font-semibold uppercase tracking-wide text-ink-faint">
          24h
        </div>
        {weekDates.map((d) => {
          const count = plans.filter((p) => p.businessDate === d && p.status !== 'SKIPPED').length;
          const { weekday, dayMonth } = splitShortDay(d);
          return (
            <div
              key={d}
              className="flex items-center justify-between gap-1 border-l border-border-soft px-2.5 py-2"
            >
              <button
                type="button"
                onClick={() => onJumpToDay(d)}
                className="group cursor-pointer text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
                aria-label={`View 24h day roster for ${formatShortDay(d)}`}
              >
                <div className="text-[13px] font-semibold text-ink-strong group-hover:underline">
                  {weekday}
                </div>
                <div className="text-[12px] tabular-nums text-ink-muted">
                  {dayMonth} · {count}
                </div>
              </button>
              {canPlan && (
                <button
                  type="button"
                  onClick={() => onCreatePlan({ date: d })}
                  className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-button text-ink-muted transition-colors hover:bg-surface hover:text-ink-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
                  aria-label={`Plan shift on ${formatShortDay(d)}`}
                >
                  <Icon name="plus" size="xs" aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* 24h proportional vertical canvas */}
      <div className="grid h-[576px] min-w-[1060px] grid-cols-[58px_repeat(7,minmax(140px,1fr))]">
        {/* Time axis gutter */}
        <div className="relative select-none bg-surface-alt/50">
          {ticks.slice(0, 6).map((tick, i) => {
            const tickStyle: React.CSSProperties = { top: `${(i / 6) * 100}%` };
            return <AxisTick key={`${tick}-${i}`} style={tickStyle} label={tick} />;
          })}
          <div className="absolute inset-x-0 bottom-1 pr-2 text-right font-mono text-[12px] leading-none tabular-nums text-ink-faint">
            {ticks[6]}
          </div>
        </div>

        {/* 7 day columns */}
        {weekDates.map((d) => {
          const datePlans = plans.filter((p) => p.businessDate === d);
          const laidOut = assignDayLanes(datePlans, dayStartsAt);

          return (
            <div
              key={d}
              data-testid={`week-col-${d}`}
              className="relative h-full border-l border-border-soft bg-canvas/30"
            >
              {/* 4-hour horizontal guide lines */}
              <div className="pointer-events-none absolute inset-0 grid grid-rows-6">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="border-b border-border-soft/70 last:border-b-0" />
                ))}
              </div>

              {laidOut.length === 0 ? (
                canPlan ? (
                  <div className="absolute inset-0 flex items-center justify-center p-2">
                    <button
                      type="button"
                      onClick={() => onCreatePlan({ date: d })}
                      className="cursor-pointer rounded-button border border-dashed border-border-soft px-2.5 py-1.5 text-[12px] text-ink-faint transition-colors hover:border-border-strong hover:bg-surface hover:text-ink-muted"
                    >
                      + Plan
                    </button>
                  </div>
                ) : null
              ) : (
                laidOut.map(({ plan, topPct, heightPct, lane, totalLanes }) => {
                  const planConflicts = conflictsByPlan.get(plan.id) ?? [];
                  const hasConflict = planConflicts.length > 0;
                  const compact = totalLanes > 1;
                  const rangeLabel = formatTimeRange12h(plan.startTime, plan.endTime);
                  const blockStyle: React.CSSProperties = {
                    top: `calc(${topPct}% + 2px)`,
                    height: `calc(${heightPct}% - 4px)`,
                    left: `calc(${(lane / totalLanes) * 100}% + 2px)`,
                    width: `calc(${100 / totalLanes}% - 4px)`,
                  };
                  const tooltipLines = [
                    `${plan.templateName} (${rangeLabel})`,
                    ...plan.assignments.map((a) => {
                      const du = dispenserLabel({ duCode: a.duCode, duName: a.duName }) ?? a.duCode;
                      const pos = plan.terminalLinks
                        .filter((t) => t.duId === a.duId)
                        .map((t) => t.terminalLabel);
                      return `${du}: ${a.userName}${pos.length ? ` [${pos.join(', ')}]` : ''}`;
                    }),
                    ...(hasConflict
                      ? [
                          'Conflicts:',
                          ...planConflicts.map((c) => describeConflict(c, conflictLookup)),
                        ]
                      : []),
                  ].join('\n');

                  return (
                    <Tooltip key={plan.id} content={tooltipLines}>
                      <GanttBarButton
                        style={blockStyle}
                        onClick={() => onSelectPlan(plan)}
                        aria-label={`${plan.templateName} ${rangeLabel} on ${formatShortDay(d)}${hasConflict ? ', overlap warning' : ''}`}
                        className={`absolute flex cursor-pointer flex-col overflow-hidden rounded-card border px-1.5 py-1.5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand ${planSurfaceClass(plan.status, hasConflict)}`}
                      >
                        <div className="flex shrink-0 items-center justify-between gap-1">
                          <span className="truncate text-[12px] font-semibold">
                            {plan.templateName}
                          </span>
                          {hasConflict ? (
                            <Icon
                              name="alert-triangle"
                              size="xs"
                              className="shrink-0 text-warning-fg"
                              aria-label="Overlap warning"
                            />
                          ) : (
                            <Dot size="sm" tone={STATUS_MAP[planPumpStatus(plan.status)].tone} />
                          )}
                        </div>
                        <div className="shrink-0 font-mono text-[12px] leading-tight tabular-nums text-ink-muted">
                          {rangeLabel}
                        </div>
                        <div className="mt-1.5 flex flex-col gap-0.5 overflow-hidden text-[12px]">
                          {plan.assignments.map((a) => {
                            const du =
                              dispenserLabel({ duCode: a.duCode, duName: a.duName }) ?? a.duCode;
                            return (
                              <div
                                key={a.duId}
                                className="flex items-center justify-between gap-1 truncate"
                              >
                                <span className="shrink-0 font-mono text-ink-muted">{du}</span>
                                <span className="truncate text-ink-strong">
                                  {compact ? initialsOf(a.userName) : a.userName}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </GanttBarButton>
                    </Tooltip>
                  );
                })
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  );
};

interface DrawerState {
  open: boolean;
  plan: ShiftPlanWithAssignments | null;
  defaultDate: string;
  defaultTemplateId?: string;
  defaultDuId?: string;
}

export const ShiftPlanningTab: React.FC<ShiftPlanningTabProps> = ({
  stationId,
  currentBusinessDate,
  dayStartsAt,
  canPlan,
  canOpen,
  onOpenFromPlan,
}) => {
  const toast = useToast();
  const [scope, setScope] = useState<ScopeView>('day');
  const [selectedDate, setSelectedDate] = useState(currentBusinessDate);
  const [drawerState, setDrawerState] = useState<DrawerState>({
    open: false,
    plan: null,
    defaultDate: currentBusinessDate,
  });
  const copyKeys = useRef<Map<string, SubmitKeySession>>(new Map());

  const weekDates = useMemo(() => weekDatesFor(selectedDate), [selectedDate]);
  const visibleFrom = scope === 'day' ? selectedDate : weekDates[0];
  const visibleTo = scope === 'day' ? selectedDate : weekDates[6];
  // Fetch ±1 day so live drawer conflict checks detect overnight overlaps at range edges.
  const queryFrom = useMemo(() => shiftBusinessDate(visibleFrom, -1), [visibleFrom]);
  const queryTo = useMemo(() => shiftBusinessDate(visibleTo, 1), [visibleTo]);

  const plansQ = useShiftPlans(stationId, queryFrom, queryTo);
  const dispensersQ = useDispensers(stationId);
  const terminalsQ = usePaymentTerminals(stationId);
  const usersQ = useUsers();
  const copyMutation = useCopyShiftPlansMutation();

  const allPlans = useMemo(() => plansQ.data?.plans ?? [], [plansQ.data]);
  const allWarnings = useMemo(() => plansQ.data?.warnings ?? [], [plansQ.data]);

  const visiblePlans = useMemo(
    () => allPlans.filter((p) => p.businessDate >= visibleFrom && p.businessDate <= visibleTo),
    [allPlans, visibleFrom, visibleTo],
  );
  const dayPlans = useMemo(
    () => allPlans.filter((p) => p.businessDate === selectedDate),
    [allPlans, selectedDate],
  );
  const conflictsByPlan = useMemo(() => groupConflictsByPlan(allWarnings), [allWarnings]);

  const dispensers = useMemo(
    () => filterActiveDispensers(dispensersQ.data as ShiftPlanDispenserOption[] | undefined),
    [dispensersQ.data],
  );
  const terminals = useMemo(
    () => filterActiveByFlag(terminalsQ.data as ShiftPlanTerminalOption[] | undefined),
    [terminalsQ.data],
  );
  const staff = useMemo(
    () => filterActiveByFlag(usersQ.data as ShiftPlanStaffOption[] | undefined),
    [usersQ.data],
  );

  const conflictLookup = useMemo(
    () => buildConflictLookup(allPlans, dispensers, staff, terminals),
    [allPlans, dispensers, staff, terminals],
  );

  const ticks = useMemo(() => timelineTicks(dayStartsAt), [dayStartsAt]);

  const dayConflictCount = useMemo(() => {
    const dayIds = new Set(dayPlans.map((p) => p.id));
    return allWarnings.filter((w) => dayIds.has(w.planId)).length;
  }, [dayPlans, allWarnings]);

  const handleCopyForward = async () => {
    const mode = scope;
    const sourceStartDate =
      mode === 'day' ? shiftBusinessDate(selectedDate, -1) : shiftBusinessDate(weekDates[0], -7);
    const targetStartDate = mode === 'day' ? selectedDate : weekDates[0];
    const body = { stationId, mode, sourceStartDate, targetStartDate };
    const copyScope = `shift-plan:copy:${stationId}:${mode}:${targetStartDate}`;
    let session = copyKeys.current.get(copyScope);
    if (!session) {
      session = officeSubmitKeys.session(copyScope);
      copyKeys.current.set(copyScope, session);
    }

    try {
      const res = await sendKeyed(session, body, (idempotencyKey) =>
        copyMutation.mutateAsync({ body, idempotencyKey }),
      );
      copyKeys.current.delete(copyScope);
      const summary = formatCopyToastMessage(res);
      if (summary.isInfoOnly) {
        toast.info(summary.description, { title: summary.title });
      } else {
        toast.success(summary.description, { title: summary.title });
      }
    } catch (err: unknown) {
      toast.error(
        err instanceof Error && err.message ? err.message : 'Could not copy shift plans.',
        { title: 'Copy failed' },
      );
    }
  };

  const openCreateDrawer = (defaults?: { date?: string; templateId?: string; duId?: string }) => {
    setDrawerState({
      open: true,
      plan: null,
      defaultDate: defaults?.date ?? selectedDate,
      defaultTemplateId: defaults?.templateId,
      defaultDuId: defaults?.duId,
    });
  };

  const openEditDrawer = (plan: ShiftPlanWithAssignments) => {
    setDrawerState({
      open: true,
      plan,
      defaultDate: plan.businessDate,
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Control bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            aria-label="Roster view"
            value={scope}
            onChange={(v) => setScope(v)}
            options={[
              { value: 'day', label: 'Day' },
              { value: 'week', label: 'Week' },
            ]}
          />
          <div className="inline-flex items-center gap-1 rounded-button border border-border-strong bg-surface p-0.5">
            <Button
              variant="ghost"
              size="xs"
              aria-label={scope === 'day' ? 'Previous day' : 'Previous week'}
              onClick={() =>
                setSelectedDate((d) => shiftBusinessDate(d, scope === 'day' ? -1 : -7))
              }
            >
              <Icon name="chevron-left" size="xs" aria-hidden="true" />
            </Button>
            <span className="px-2 text-[13px] font-medium tabular-nums text-ink-strong">
              {scope === 'day'
                ? formatShortDay(selectedDate)
                : formatDateSpan(weekDates[0], weekDates[6], {
                    referenceDate: currentBusinessDate,
                  })}
            </span>
            <Button
              variant="ghost"
              size="xs"
              aria-label={scope === 'day' ? 'Next day' : 'Next week'}
              onClick={() => setSelectedDate((d) => shiftBusinessDate(d, scope === 'day' ? 1 : 7))}
            >
              <Icon name="chevron-right" size="xs" aria-hidden="true" />
            </Button>
          </div>
          {selectedDate !== currentBusinessDate && (
            <Button variant="ghost" size="xs" onClick={() => setSelectedDate(currentBusinessDate)}>
              Today
            </Button>
          )}
        </div>

        {canPlan && (
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              loading={copyMutation.isPending}
              disabled={copyMutation.isPending}
              leftIcon={<Icon name="copy" size="xs" aria-hidden="true" />}
              onClick={() => void handleCopyForward()}
            >
              {scope === 'day' ? 'Copy from yesterday' : 'Copy from last week'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Icon name="plus" size="xs" aria-hidden="true" />}
              onClick={() => openCreateDrawer({ date: selectedDate })}
            >
              Plan shift
            </Button>
          </div>
        )}
      </div>

      {scope === 'day' && dayConflictCount > 0 && (
        <Banner
          severity="warning"
          title={`${dayConflictCount} overlap warning${dayConflictCount === 1 ? '' : 's'} on ${formatShortDay(selectedDate)}`}
        >
          Overlapping Shift Templates share an Attendant, Dispenser, or Payment Terminal. Click any
          highlighted slot to adjust — plans stay editable and never block ad-hoc Shift opening.
        </Banner>
      )}

      <DataSection
        title="shift plans"
        query={scope === 'day' ? [plansQ, dispensersQ] : plansQ}
        shape="cards"
        placeholderHeight={380}
        enabled
      >
        {scope === 'day' ? (
          <DayGanttView
            selectedDate={selectedDate}
            dayStartsAt={dayStartsAt}
            ticks={ticks}
            dispensers={dispensers}
            dayPlans={dayPlans}
            conflictsByPlan={conflictsByPlan}
            conflictLookup={conflictLookup}
            canPlan={canPlan}
            onSelectPlan={openEditDrawer}
            onCreatePlan={openCreateDrawer}
          />
        ) : (
          <Week24hGridView
            weekDates={weekDates}
            dayStartsAt={dayStartsAt}
            ticks={ticks}
            plans={visiblePlans}
            conflictsByPlan={conflictsByPlan}
            conflictLookup={conflictLookup}
            canPlan={canPlan}
            onSelectPlan={openEditDrawer}
            onCreatePlan={openCreateDrawer}
            onJumpToDay={(date) => {
              setSelectedDate(date);
              setScope('day');
            }}
          />
        )}
      </DataSection>

      <ShiftPlanDrawer
        isOpen={drawerState.open}
        onClose={() => setDrawerState((s) => ({ ...s, open: false }))}
        stationId={stationId}
        plan={drawerState.plan}
        defaultDate={drawerState.defaultDate}
        defaultTemplateId={drawerState.defaultTemplateId}
        defaultDuId={drawerState.defaultDuId}
        allPlans={allPlans}
        loadedRange={{ from: queryFrom, to: queryTo }}
        dayStartsAt={dayStartsAt}
        canPlan={canPlan}
        canOpen={canOpen}
        onOpenFromPlan={onOpenFromPlan}
        onEditPlan={openEditDrawer}
      />
    </div>
  );
};
