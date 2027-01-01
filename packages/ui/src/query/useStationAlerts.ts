import React from 'react';
import {
  useBusinessDayStatus,
  useInventoryItems,
  useInventoryStatus,
  useReceivables,
  useTankLevelSettings,
} from './hooks.js';
import {
  DEFAULT_TANK_LEVEL_SETTINGS,
  RECEIVABLES_AGING_EDGES,
  daysOfCoverLeft,
  deriveDuHandoverStatuses,
  shiftDisplayLabel,
  TANK_TONE_ALERT,
  type DensityTodaySummary,
  type HandoverShiftLike,
  type TankLevelSettings,
} from '@pump/shared';
import { formatQty } from '../utils/format.js';
import { tankPct, classifyTank, OVER_CAPACITY_EXPLANATION } from '../utils/stock.js';

/**
 * useStationAlerts — the single source of "things needing attention" derived
 * from station data. Feeds BOTH the top-bar notification bell and the
 * dashboard's exceptions panel so they never drift.
 *
 * Currently covers stock health (tanks low/critical/over capacity) and oversold inventory.
 * Sync alerts are added by the consumer (they come from connection state, not
 * station data); variance/receivable alerts can be layered on by the consumer
 * from its own data. Tank thresholds are the station's tank levels (#520).
 */

export type AlertSeverity = 'danger' | 'warning' | 'info';

/** Shift-side inputs to the derivation: open Shifts, the schedule and today's density. */
export interface ShiftAlertInput {
  now: number;
  timeZone: string;
  dayStartsAt?: string;
  /** The running Shifts from GET /shifts/status (full). */
  activeShifts?: readonly (HandoverShiftLike & {
    id: string;
    businessDate?: string | null;
    shiftSequence?: number | null;
    duCodes?: string[];
  })[];
  /** The Shift to prompt for when none is running (`nextShiftToOpen`), or null. */
  nextShift?: { sequence: number } | null;
  /** GET /transactions/density/today (only the missing-product fields are read). */
  densityToday?: Pick<DensityTodaySummary, 'missingCount' | 'missingProducts'> | null;
}

export interface StationAlert {
  id: string;
  severity: AlertSeverity;
  category: 'stock' | 'oversold' | 'shift' | 'density' | 'receivable' | 'day';
  title: string;
  meta?: string;
  actionLabel?: string;
  actionPath?: string;
  actionShiftId?: string;
  /** Inventory tab + entity to focus when the alert is actioned (deep-link). */
  actionTab?: 'tanks' | 'items';
  actionEntityId?: string;
  /** Number of things this alert stands for (badge counts). */
  count?: number;
}

/** Money-side inputs (Owner/Manager/Accountant only; never fetched for Staff). */
export interface MoneyAlertInput {
  /** Customers whose oldest unpaid debit is past the mid aging edge. */
  overdueCustomers: number;
  /** Earlier Business Days still open. */
  openPastDays: number;
}

export function countOverdueCustomers(
  customers: { oldestUnpaidDays: number | null }[] = [],
): number {
  return customers.filter((c) => (c.oldestUnpaidDays ?? 0) > RECEIVABLES_AGING_EDGES.midMaxDays)
    .length;
}

/** Receivable and open-day alerts, one each, carrying their count. */
export function deriveMoneyAlerts(input: MoneyAlertInput): StationAlert[] {
  const list: StationAlert[] = [];
  if (input.overdueCustomers > 0) {
    list.push({
      id: 'overdue-customers',
      severity: 'warning',
      category: 'receivable',
      title: `${input.overdueCustomers} overdue ${input.overdueCustomers === 1 ? 'customer' : 'customers'}`,
      count: input.overdueCustomers,
      actionLabel: 'Customers',
      actionPath: '/customers',
    });
  }
  if (input.openPastDays > 0) {
    list.push({
      id: 'open-past-days',
      severity: 'warning',
      category: 'day',
      title: `${input.openPastDays} earlier ${input.openPastDays === 1 ? 'day' : 'days'} still open`,
      count: input.openPastDays,
      actionLabel: 'Review',
      actionPath: '/shifts',
    });
  }
  return list;
}

/** Counts the sidebar badges show, read from the derived alerts. */
export function alertBadgeCounts(alerts: readonly StationAlert[]) {
  const countOf = (id: string) => alerts.find((a) => a.id === id)?.count ?? 0;
  return {
    inventoryAlerts: alerts.filter((a) => a.category === 'stock' || a.category === 'oversold')
      .length,
    overdueCustomers: countOf('overdue-customers'),
    openPastDays: countOf('open-past-days'),
  };
}

const SEV_RANK: Record<AlertSeverity, number> = { danger: 0, warning: 1, info: 2 };

/** To-dos for the running shift, the open-shift prompt and today's density. */
export function deriveShiftAlerts(input: ShiftAlertInput): StationAlert[] {
  const list: StationAlert[] = [];
  const { activeShifts = [], now, timeZone, dayStartsAt } = input;
  const concurrent = activeShifts.length > 1;

  for (const shift of activeShifts) {
    const statuses = deriveDuHandoverStatuses(shift, now, timeZone, dayStartsAt);
    const open = statuses.filter((s) => s !== 'recorded').length;
    if (open > 0) {
      const overdue = statuses.includes('due');
      const n = `${open} ${open === 1 ? 'handover' : 'handovers'}`;
      list.push({
        id: concurrent ? `handovers-${shift.id}` : 'handovers',
        severity: overdue ? 'danger' : 'warning',
        category: 'shift',
        title: overdue ? `${n} overdue` : `${n} to record`,
        ...(concurrent && {
          meta: [
            `Shift ${shiftDisplayLabel({ ...shift, shiftId: shift.id })}`,
            ...(shift.duCodes ?? []),
          ].join(' · '),
          actionShiftId: shift.id,
        }),
        actionLabel: 'Open',
        actionPath: '/shifts',
      });
    }
  }
  if (activeShifts.length === 0 && input.nextShift) {
    list.push({
      id: 'open-shift',
      severity: 'info',
      category: 'shift',
      title: `Open Shift ${input.nextShift.sequence}`,
      actionLabel: 'Open',
      actionPath: '/shifts',
    });
  }

  const missing = input.densityToday;
  if (missing && missing.missingCount > 0) {
    list.push({
      id: 'density',
      severity: 'warning',
      category: 'density',
      title: 'Morning density not recorded',
      meta: missing.missingProducts.map((p) => p.productName).join(' · ') || undefined,
    });
  }

  return list;
}

export function deriveStationAlerts(
  tanks: any[] = [],
  items: any[] = [],
  shift?: ShiftAlertInput | null,
  money?: MoneyAlertInput | null,
  tankLevels: TankLevelSettings = DEFAULT_TANK_LEVEL_SETTINGS,
): StationAlert[] {
  const list: StationAlert[] = [];

  tanks.forEach((t: any) => {
    if (t.waitingOnDecantation) {
      list.push({
        id: `decantation-${t.id}`,
        severity: 'warning',
        category: 'stock',
        title: `${t.name} waiting on decantation`,
        meta: 'Pending measurement',
        actionLabel: 'Stock',
        actionPath: '/inventory',
        actionTab: 'tanks',
        actionEntityId: t.id,
      });
    }
    const cap = Number(t.capacity) || 0;
    const vol = Number(t.currentVolume) || 0;
    if (!cap) return;
    const pct = tankPct(vol, cap);
    const level = classifyTank(pct, tankLevels);
    if (level === 'ok') return;
    list.push({
      id: `tank-${t.id}`,
      severity: level === 'critical' ? 'danger' : level === 'over' ? 'info' : 'warning',
      category: 'stock',
      title:
        level === 'critical'
          ? `${t.name} ${TANK_TONE_ALERT.critical}`
          : level === 'over'
            ? `${t.name} book stock over capacity`
            : `${t.name} ${TANK_TONE_ALERT.low}`,
      meta:
        level === 'over'
          ? `${t.productName} · ${pct.toFixed(0)}% · ${formatQty(vol, 0)} L. ${OVER_CAPACITY_EXPLANATION}`
          : [
              `${t.productName} · ${pct.toFixed(0)}% · ${formatQty(vol, 0)} L`,
              // Days of cover from the server; absent without sales history.
              daysOfCoverLeft(t.daysOfCover),
            ]
              .filter(Boolean)
              .join(' · '),
      actionLabel: 'Stock',
      actionPath: '/inventory',
      actionTab: 'tanks',
      actionEntityId: t.id,
    });
  });

  items.forEach((i: any) => {
    if (Number(i.quantity) < 0) {
      list.push({
        id: `item-${i.productId}`,
        severity: 'danger',
        category: 'oversold',
        title: `${i.name} oversold`,
        meta: `${formatQty(Number(i.quantity))} ${i.unit ?? ''}`.trim(),
        actionLabel: 'Stock',
        actionPath: '/inventory',
        actionTab: 'items',
        actionEntityId: i.productId,
      });
    }
  });

  // TODO: raise merchandise low-stock alerts here once products carry a reorder level.

  if (shift) list.push(...deriveShiftAlerts(shift));
  if (money) list.push(...deriveMoneyAlerts(money));

  return list.sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity]);
}

/**
 * `shift` (optional, memoised by the caller) adds the shift to-dos: the
 * dashboard's Your shift column passes it; the bell does not.
 * `money` turns on the receivable / open-day alerts (their queries are only
 * enabled when `money.enabled`, so Staff never request money data); only the
 * sidebar badges ask for it.
 */
export function useStationAlerts(
  stationId: string | null | undefined,
  enabled = true,
  shift?: ShiftAlertInput | null,
  money?: { enabled: boolean; businessDate?: string } | null,
): StationAlert[] {
  const { data: tanks } = useInventoryStatus(stationId, { enabled } as any);
  const { data: items } = useInventoryItems(stationId, { enabled } as any);
  const tankLevels = useTankLevelSettings(stationId);
  const moneyOn = !!money?.enabled && enabled && !!stationId;
  const { data: receivables } = useReceivables(stationId, { enabled: moneyOn });
  const { data: day } = useBusinessDayStatus(stationId, money?.businessDate, {
    enabled: moneyOn,
  });

  return React.useMemo(() => {
    if (!enabled) return [];
    const moneyInput = moneyOn
      ? {
          overdueCustomers: countOverdueCustomers(receivables?.customers),
          openPastDays: day?.pastOpenBusinessDays?.length ?? 0,
        }
      : null;
    return deriveStationAlerts(tanks || [], items || [], shift, moneyInput, tankLevels);
  }, [tanks, items, enabled, shift, moneyOn, receivables, day, tankLevels]);
}
