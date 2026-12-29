import { useMemo } from 'react';
import {
  useCustomers,
  useDailyDssrPreview,
  useDailyDssrRange,
  useInventoryStatus,
  useShiftStatus,
  useStationSuppliers,
} from '@pump/ui';
import {
  businessDateSettings,
  resolveBusinessDate,
  resolveTankLevelSettings,
  shiftBusinessDate,
} from '@pump/shared';
import type { Role, Station } from '@pump/shared';
import { useMobileAlerts } from '../../lib/alerts.js';
import { deriveMoney, deriveTanks, deriveTiles } from '../../lib/home/figures.js';
import { businessDateLabel } from '../../lib/dates.js';
import { deriveLiveShift, readOpenShifts } from '../../lib/home/live.js';
import {
  deriveComparison,
  deriveSales,
  deriveSplitBar,
  deriveTrend,
  readSnapshot,
  trendWindow,
} from '../../lib/home/sales.js';
import { useNow } from '../../lib/useNow.js';

/**
 * Everything Home shows, from the existing read endpoints (operational tier:
 * DSSR preview, shift status, inventory; semi: customers, suppliers). The
 * derivations are pure and live in `lib/home`; this only wires queries to them.
 */
export function useHomeData(station: Station, role: Role | null = null) {
  const { timeZone, dayStartsAt } = businessDateSettings(station.settings);
  const now = useNow();
  // The Current Business Date: station timezone, rolled back before Day Start.
  const today = resolveBusinessDate({ now: new Date(now), timeZone, dayStartsAt });
  const previousDate = shiftBusinessDate(today, -1);
  const window = trendWindow(today);

  const previewQ = useDailyDssrPreview(station.id, today);
  const previousQ = useDailyDssrPreview(station.id, previousDate);
  const rangeQ = useDailyDssrRange(station.id, window.from, window.to);
  const statusQ = useShiftStatus(station.id);
  const tanksQ = useInventoryStatus(station.id);
  const customersQ = useCustomers();
  // Payables are the Station's own (#575), as on the Money tab.
  const suppliersQ = useStationSuppliers(station.id);
  const alerts = useMobileAlerts(station, role);
  // The station comes from the stations query, so a saved threshold change lands here too.
  const tankLevels = useMemo(() => resolveTankLevelSettings(station.settings), [station.settings]);

  const preview = previewQ.data;
  const previous = previousQ.data;
  const range = rangeQ.data;
  const status = statusQ.data;
  const tanks = tanksQ.data;
  const customers = customersQ.data;
  const suppliers = suppliersQ.data;

  return useMemo(() => {
    const snap = readSnapshot(preview);
    const sales = deriveSales(snap);
    const live = deriveLiveShift(status, today, now, timeZone);
    const openShifts = readOpenShifts(status);
    // Fuel is still to be counted if any Shift belongs to the Current Business Date.
    const openShiftsInDay = openShifts.filter(
      (shift) => !shift.businessDate || shift.businessDate === today,
    );
    const [firstInDay] = openShiftsInDay;
    const openFuelLabel =
      openShiftsInDay.length > 1
        ? 'Open shifts'
        : firstInDay && String(firstInDay.templateName || 'Shift');
    const trend = deriveTrend(range);
    return {
      today,
      dateLabel: businessDateLabel(today),
      live,
      openShiftCount: openShifts.length,
      openFuelLabel: openFuelLabel ?? null,
      sales,
      split: deriveSplitBar(sales.closedShifts, openShiftsInDay.length > 0),
      comparison: previous ? deriveComparison(sales, readSnapshot(previous), previousDate) : null,
      trend: trend.length >= 2 ? trend : [],
      tiles: deriveTiles(snap),
      tanks: deriveTanks(tanks, tankLevels),
      money: deriveMoney(customers, suppliers),
      alerts,
      salesLoading: previewQ.isLoading,
      salesError: previewQ.isError && !preview,
      shiftLoading: statusQ.isLoading,
    };
  }, [
    preview,
    previous,
    range,
    status,
    tanks,
    tankLevels,
    customers,
    suppliers,
    alerts,
    today,
    previousDate,
    now,
    timeZone,
    previewQ.isLoading,
    previewQ.isError,
    statusQ.isLoading,
  ]);
}
