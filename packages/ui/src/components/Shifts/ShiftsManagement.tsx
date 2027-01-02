import React, { useCallback, useRef, useEffect, useMemo, useState } from 'react';
import { useNavIntentEntry, clearNavIntent } from '../../nav-intent/store.js';
import { ROUTES, parseShiftCloseRoute, shiftCloseRoute } from '../../nav-intent/routes.js';
import type { RouteNavigate } from '../../nav-intent/useRoutePath.js';
import { useQueryClient } from '@tanstack/react-query';
import { formatShortDay } from '../../utils/format.js';
import {
  CloudShiftService,
  type CancelledShiftSetupSnapshot,
  type ShiftPlanWithAssignments,
} from '../../services/cloud.js';
import { ShiftSummaryView } from './ShiftSummaryView.js';
import { HandoverDrawer } from './HandoverDrawer.js';
import { EditShiftSetupDrawer } from './EditShiftSetupDrawer.js';
import { CancelShiftDrawer } from './CancelShiftDrawer.js';
import { handoverProductCash } from './handoverFigures.js';
import { ShiftHistoryTab } from './ShiftHistoryTab.js';
import { CloseShiftPage } from './CloseShiftPage.js';
import { ShiftCloseSuccess } from './ShiftCloseSuccess.js';
import { BusinessDayTab } from './BusinessDayTab.js';
import { ShiftPlanningTab } from './ShiftPlanningTab.js';
import { UpNextPlanStrip } from './UpNextPlanStrip.js';
import { seedStaffAssignments } from './seedStaffAssignments.js';
import { buildOpenShiftAssignments, clearDuFromSetup } from './openShiftAssignments.js';
import { OpenShiftForm } from './OpenShiftForm.js';
import { noRateRefusal } from './shiftRates.js';
import { LiveShiftView } from './LiveShiftView.js';
import { IdleShiftView } from './IdleShiftView.js';
import { ShiftsHeaderActions, type RecordAction } from './ShiftsHeaderActions.js';
import { dayFigures } from './businessDayModel.js';
import {
  liveShiftState,
  nozzleGroups,
  type PreHandoverTotals,
  type StaffAssignmentInput,
} from './liveShiftModel.js';
import { useCloseShiftFlow } from './useCloseShiftFlow.js';
import { PageFrame } from '../page-frame/index.js';
import {
  Button,
  DataSection,
  Dot,
  EmptyState,
  Icon,
  Skeleton,
  Tabs,
  tabPanelProps,
  type TabItem,
} from '../../pump-ds/index.js';
import { useToast, withNextStep } from '../primitives/ToastProvider.js';
import { useRefreshTask, useRunTask } from '../../utils/runTask.js';
import {
  useShiftStatus,
  useShiftTransactions,
  useInventoryStatus,
  useInvalidateOperational,
  useDailyDssrPreview,
  useUpNextShiftPlans,
  useUpdateShiftPlanMutation,
  queryKeys,
} from '../../query/hooks.js';
import type { PendingTankDipWorkflow } from '../../query/stockCountMutation.js';
import { openQuickEntry, useQuickEntry, type QuickEntryType } from '../../quick-entry/store.js';
import {
  businessDateSettings,
  can,
  canAny,
  dispenserLabel,
  shiftDisplayLabel,
  type BusyShiftResources,
  Station,
} from '@pump/shared';
import { principalFor } from '../../access/effectivePrincipal.js';
import type { OpenShiftFormValues } from '@pump/shared';
import { useStationBusinessDate } from '../../hooks/useStationBusinessDate.js';
import { refreshShiftStatus } from './refreshShiftStatus.js';
import { useHandoverWrites, useShiftMoneyState } from './handoverWrites.js';
import { useNow } from './useNow.js';
import {
  officeSubmitKeys,
  sendKeyed,
  type SubmitKeySession,
} from '../../office-records/submitKeys.js';

const shiftService = new CloudShiftService();
const TABS_ID = 'shifts';

interface ShiftTotals {
  cashCollections: number;
  cashExpenses: number;
  cardCollections: number;
  upiCollections: number;
  creditSales: number;
  expenseCount: number;
}

/** Derive the live shift totals from a shift-transactions payload (pure). */
function computeShiftTotals(txs: any): ShiftTotals {
  const collections = txs?.collections ?? [];
  const expenses = txs?.expenses ?? [];
  const byMethod = (method: string) =>
    collections
      .filter((c: any) => c.paymentMethod === method)
      .reduce((sum: number, c: any) => sum + Number(c.amount), 0);
  return {
    cashCollections: byMethod('Cash'),
    cardCollections: byMethod('Card'),
    upiCollections: byMethod('UPI'),
    creditSales: (txs?.creditSales ?? []).reduce(
      (sum: number, r: any) => sum + Number(r.amount),
      0,
    ),
    cashExpenses: expenses.reduce((sum: number, e: any) => sum + Number(e.amount), 0),
    expenseCount: expenses.length,
  };
}

interface ShiftsManagementProps {
  selectedStation: Station | null;
  userRole: 'Owner' | 'Manager' | 'Accountant' | 'Staff';
  userName: string;
  /**
   * Required, not optional (#244). Both shells pass it; making it mandatory
   * means a future host cannot quietly drop the Business Day tab's "See older"
   * affordance, which is the only route to a day beyond the recent window.
   */
  onNavigate: (path: string) => void;
  /**
   * The shell's current path. `/shifts/<id>/close` is the Close shift page
   * (#534). Omitted, the page keeps its own (no address of its own).
   */
  route?: string;
  /** Changes the path; `{ replace: true }` rewrites the entry (a step change). */
  onRouteChange?: RouteNavigate;
}

export const ShiftsManagement: React.FC<ShiftsManagementProps> = ({
  selectedStation,
  userRole,
  onNavigate,
  route: shellRoute,
  onRouteChange,
}) => {
  // The page's address: the shell's when it passes one, else its own.
  const [ownRoute, setOwnRoute] = useState<string>(ROUTES.shifts);
  const route = shellRoute ?? ownRoute;
  const goRoute = useCallback<RouteNavigate>(
    (next, options) =>
      onRouteChange
        ? onRouteChange(next, options)
        : setOwnRoute((prev) => (typeof next === 'function' ? next(prev) : next)),
    [onRouteChange],
  );
  const closeRoute = parseShiftCloseRoute(route);
  const onCloseRoute = !!closeRoute;
  const now = useNow();
  const stationId = selectedStation?.id ?? null;
  const stationSettings = (selectedStation?.settings ?? {}) as {
    timezone?: string;
    business_day_starts_at?: string;
  };
  // The Open shift form's clock: its planned window and rate times (#619).
  const stationClock = useMemo(
    () => businessDateSettings(selectedStation?.settings),
    [selectedStation?.settings],
  );
  const currentBusinessDate = useStationBusinessDate(
    stationSettings.timezone,
    stationSettings.business_day_starts_at,
  );
  const canWorkLiveShift = can(principalFor(userRole), 'shifts.viewLive');
  const canViewPlanning = can(principalFor(userRole), 'pages.shifts');
  const statusQ = useShiftStatus(stationId, { refetchOnWindowFocus: false });
  const upNextQ = useUpNextShiftPlans(stationId, {
    enabled: !!stationId && canViewPlanning,
  });
  const skipPlanMutation = useUpdateShiftPlanMutation();
  const [skippingPlanId, setSkippingPlanId] = useState<string | null>(null);
  // Idle Live shift: today so far, from the Business Day's DSR (the Dashboard
  // and Business days read the same cached preview).
  const todayQ = useDailyDssrPreview(stationId, currentBusinessDate, {
    enabled: !!stationId && statusQ.data?.activeShifts.length === 0 && canWorkLiveShift,
  });
  const todayFigures = useMemo(() => dayFigures(todayQ.data?.snapshotData), [todayQ.data]);
  const invalidateOperational = useInvalidateOperational();
  const runTask = useRunTask();
  const refresh = useRefreshTask();
  const qc = useQueryClient();
  const toast = useToast();
  const data = statusQ.data ?? null;
  const activeShifts: any[] = data?.activeShifts ?? [];
  const busyResources: BusyShiftResources | undefined = data?.busyResources;
  const idleDispensers = (
    (data?.dispensers ?? []) as Array<{ id: string; code?: string; name?: string }>
  ).filter((du) => !busyResources?.duIds[du.id]);
  const [viewingShiftSummary, setViewingShiftSummary] = useState(false);
  const [selectedShiftId, setSelectedShiftId] = useState<string | null>(null);

  // Shift Tab Sub-Navigation
  const [selectedSubTab, setSelectedSubTab] = useState<
    'today' | 'business-day' | 'history' | 'planning'
  >(canWorkLiveShift ? 'today' : 'business-day');
  const [selectedBusinessDayDate, setSelectedBusinessDayDate] = useState<string | null>(null);
  // Deep link from the top-bar business-day pill. Derived rather than synced by
  // an effect; this consumer had no re-fire guard at all and relied purely on
  // the parent nulling the prop in time.
  const { intent, token: intentToken } = useNavIntentEntry();
  const intentLiveShiftId = intent?.openLiveShiftId ?? null;
  const requestedShiftId = closeRoute?.shiftId ?? intentLiveShiftId ?? selectedShiftId;
  const activeShift =
    activeShifts.find((shift) => shift.id === requestedShiftId) ?? activeShifts[0] ?? null;
  const intentBusinessDay = intent?.openBusinessDayDate ?? null;
  // Deep link to one closed shift's summary (dashboard "Last closed shift" card).
  const intentShiftSummaryId = intent?.openShiftSummaryId ?? null;
  const intentOpenPastDays = intent?.openPastDays === true;
  const shiftSubTab =
    intentBusinessDay || intentOpenPastDays
      ? 'business-day'
      : intentShiftSummaryId
        ? 'history'
        : intentLiveShiftId
          ? 'today'
          : selectedSubTab;
  const requestedBusinessDayDate = intentBusinessDay ?? selectedBusinessDayDate;
  const setShiftSubTab = (tab: 'today' | 'business-day' | 'history' | 'planning') => {
    clearNavIntent();
    setSelectedSubTab(tab);
  };
  /**
   * BusinessDayTab reports the requested date as consumed on mount. Commit the
   * durable half — that we are on the business-day sub-tab — into local state
   * first: clearing the intent alone would drop the tab derivation and bounce
   * the operator straight back to Live shift.
   */
  const setRequestedBusinessDayDate = (date: string | null) => {
    setSelectedSubTab('business-day');
    setSelectedBusinessDayDate(date);
    clearNavIntent();
  };
  const [viewHistoryShiftId, setViewHistoryShiftId] = useState<string | null>(null);
  const requestedHistoryShiftId = intentShiftSummaryId ?? viewHistoryShiftId;
  /**
   * Mirror of `setRequestedBusinessDayDate`: commit the durable half (we are on
   * History) before clearing the intent, so dismissing the summary leaves the
   * operator in History rather than bouncing back to Live shift.
   */
  const clearRequestedHistoryShiftId = () => {
    setSelectedSubTab('history');
    setViewHistoryShiftId(null);
    clearNavIntent();
  };

  // Open Shift Form States
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [businessDate, setBusinessDate] = useState(currentBusinessDate);
  const [preserveNextShiftDate, setPreserveNextShiftDate] = useState(false);
  // The Open shift form's date follows the station's current Business Day: on
  // a station switch, and at Day Start unless a shift is open or "Start next"
  // pinned the date. Adjusted during render, so the form never shows the old day.
  // Guard so a background status refresh right after "Cancel & Re-open" does
  // not overwrite the pre-filled OpenShiftForm state (#841).
  const [prefillFromCancel, setPrefillFromCancel] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [editSetupOpen, setEditSetupOpen] = useState(false);
  const [cancelShiftOpen, setCancelShiftOpen] = useState(false);
  const [openFormVisible, setOpenFormVisible] = useState(false);
  const [dateSyncStationId, setDateSyncStationId] = useState(stationId);
  const [dateSyncBusinessDate, setDateSyncBusinessDate] = useState(currentBusinessDate);
  if (stationId !== dateSyncStationId) {
    setDateSyncStationId(stationId);
    setSelectedShiftId(null);
    setDateSyncBusinessDate(currentBusinessDate);
    setPreserveNextShiftDate(false);
    setPrefillFromCancel(false);
    setSelectedPlanId(null);
    setEditSetupOpen(false);
    setCancelShiftOpen(false);
    setOpenFormVisible(false);
    setBusinessDate(currentBusinessDate);
  } else if (currentBusinessDate !== dateSyncBusinessDate) {
    setDateSyncBusinessDate(currentBusinessDate);
    if ((openFormVisible || !activeShift) && !preserveNextShiftDate)
      setBusinessDate(currentBusinessDate);
  }
  const [staffAssignments, setStaffAssignments] = useState<
    { userId: string; duId: string; openingFloat: number }[]
  >([]);
  // In-service DUs explicitly toggled "Off this shift" (#848).
  const [skippedDuIds, setSkippedDuIds] = useState<Set<string>>(() => new Set());
  // Terminal→DU assignment for the shift being opened. duId '' means shift-wide (any DU).
  const [terminalAssignments, setTerminalAssignments] = useState<
    { terminalId: string; duId: string }[]
  >([]);
  const [initialReadings, setInitialReadings] = useState<
    { nozzleId: string; openingReading: number }[]
  >([]);
  const [isOpening, setIsOpening] = useState(false);
  // One Idempotency-Key session for the open-shift form's lifetime: a retry
  // after a lost answer reuses the key even if the form was edited, so the
  // server refuses it as an edited retry rather than opening a second shift.
  const openShiftKeys = useRef<SubmitKeySession | null>(null);
  // Opened: the success is shown at once; the new shift renders when the
  // status refresh (background) lands.
  const [awaitingOpenedShift, setAwaitingOpenedShift] = useState(false);
  // The server's refusal of the last open for a fuel without a rate (#630).
  const [openRefusal, setOpenRefusal] = useState<{ message: string; at: number } | null>(null);
  const showOpenForm = (visible: boolean) => {
    openShiftKeys.current = null;
    setOpenRefusal(null);
    if (!visible) {
      setPrefillFromCancel(false);
      setSelectedPlanId(null);
    }
    setOpenFormVisible(visible);
  };
  // Handover Drawer states
  const [handoverDrawerOpen, setHandoverDrawerOpen] = useState(false);
  const [selectedHandoverAssignment, setSelectedHandoverAssignment] = useState<any>(null);
  const selectShift = (id: string) => {
    setSelectedShiftId(id);
    setSelectedSubTab('today');
    setOpenFormVisible(false);
    setPrefillFromCancel(false);
    setSelectedPlanId(null);
    setViewingShiftSummary(false);
    setHandoverDrawerOpen(false);
    setEditSetupOpen(false);
    setCancelShiftOpen(false);
  };
  const [takenShiftIntent, setTakenShiftIntent] = useState<number | null>(null);
  if (intentLiveShiftId && data && takenShiftIntent !== intentToken) {
    setTakenShiftIntent(intentToken);
    selectShift(intentLiveShiftId);
  }
  useEffect(() => {
    if (intentLiveShiftId && takenShiftIntent === intentToken) clearNavIntent();
  }, [intentLiveShiftId, intentToken, takenShiftIntent]);
  const handleOpenHandoverDrawer = async (assignment: any) => {
    setSelectedHandoverAssignment(assignment);
    setHandoverDrawerOpen(true);
    // Refresh the vehicle and customer caches so records added in another tab
    // or session are pickable in Customer sales; the drawer reads them through
    // their queries (a failure shows there, with Retry).
    await Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.vehicles(true) }),
      qc.invalidateQueries({ queryKey: queryKeys.customers(true) }),
    ]);
  };

  // Quick entry is handled by the global QuickEntryHost (mounted at the app shell).
  // The control-bar actions just open it via the store; submission + cache
  // invalidation live in the host.
  const qe = useQuickEntry();

  // Live shift totals derive from a cached query so any operational mutation
  // (quick entry via the global host, handovers, etc.) refreshes them via
  // invalidateOperational — no manual reload wiring.
  const shiftTxQ = useShiftTransactions(activeShift?.id ?? null);
  const shiftTotals = useMemo(() => computeShiftTotals(shiftTxQ.data), [shiftTxQ.data]);
  const beforeHandovers = useMemo<PreHandoverTotals>(
    () => ({
      card: shiftTotals.cardCollections,
      upi: shiftTotals.upiCollections,
      credit: shiftTotals.creditSales,
    }),
    [shiftTotals],
  );

  const inventoryStatusQ = useInventoryStatus(stationId);
  // Keep broad operational invalidation, then wait for the active full status
  // query so lifecycle transitions cannot render its stale active Shift.
  const loadShiftStatus = (opts?: { throwOnError?: boolean }) =>
    refreshShiftStatus(qc, invalidateOperational, stationId, opts);
  const mayClose = can(principalFor(userRole), 'shifts.close');
  // The Close shift page (#534): draft, figures, the keyed close and its outcome.
  const flow = useCloseShiftFlow({
    stationId,
    timeZone: stationSettings.timezone,
    currentBusinessDate,
    statusQ,
    activeShift,
    closeRoute,
    goRoute,
    creditSales: shiftTotals.creditSales,
    tanks: inventoryStatusQ.data ?? [],
    loadShiftStatus,
    mayClose,
  });

  // Quick entry opens the global QuickEntryHost.
  const launchQuickEntry = (type: QuickEntryType) => {
    // Office Records opened here are still office records: the drawer says so
    // ("not part of <shift>") rather than taking the shift's name as its title.
    openQuickEntry(type, {
      origin: 'shifts',
      shiftName: activeShift?.templateName ?? null,
      ...(type === 'merchandise-sale' && activeShift
        ? { defaults: { targetShiftId: activeShift.id } }
        : {}),
    });
  };

  const triggerExpenseDrawer = () => launchQuickEntry('expense');
  const triggerCollectionDrawer = () => launchQuickEntry('collection');
  const triggerPurchaseDrawer = () => launchQuickEntry('purchase');
  const triggerMerchandiseSaleDrawer = () => launchQuickEntry('merchandise-sale');

  // Record ▾ (#533): a Product sale (a Billed Sale) while a shift is open, then
  // the Office Records. Same launchers and hotkeys as the old shift bar.
  const productSaleAction: RecordAction = {
    key: 'merchandise-sale',
    label: 'Product sale',
    hotkey: 'M',
    onSelect: triggerMerchandiseSaleDrawer,
  };
  const officeRecordActions: RecordAction[] = [
    { key: 'expense', label: 'Expense', hotkey: 'E', onSelect: triggerExpenseDrawer },
    { key: 'collection', label: 'Collection', hotkey: 'C', onSelect: triggerCollectionDrawer },
    { key: 'purchase', label: 'Purchase', hotkey: 'P', onSelect: triggerPurchaseDrawer },
  ];

  // The shortcut triggers are re-created every render, so the listener reads
  // them through a ref. Adding them to the dependency list would instead tear
  // down and re-register the window listener on every render.
  const shortcutActionsRef = useRef({
    triggerExpenseDrawer,
    triggerCollectionDrawer,
    triggerMerchandiseSaleDrawer,
    triggerPurchaseDrawer,
  });
  useEffect(() => {
    shortcutActionsRef.current = {
      triggerExpenseDrawer,
      triggerCollectionDrawer,
      triggerMerchandiseSaleDrawer,
      triggerPurchaseDrawer,
    };
  });

  // Keyboard shortcuts (E/C/V/P) — active only on Today tab with an open shift and no other overlay focused.
  useEffect(() => {
    if (!activeShift?.id) return;
    if (shiftSubTab !== 'today') return;
    if (viewingShiftSummary || requestedHistoryShiftId) return;
    if (onCloseRoute || qe.open || handoverDrawerOpen) return;

    const handler = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t) {
        const tag = t.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable)
          return;
      }
      const k = e.key.toLowerCase();
      if (k === 'e') {
        e.preventDefault();
        shortcutActionsRef.current.triggerExpenseDrawer();
      } else if (k === 'c') {
        e.preventDefault();
        shortcutActionsRef.current.triggerCollectionDrawer();
      } else if (k === 'm') {
        e.preventDefault();
        shortcutActionsRef.current.triggerMerchandiseSaleDrawer();
      } else if (k === 'p') {
        e.preventDefault();
        shortcutActionsRef.current.triggerPurchaseDrawer();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [
    activeShift?.id,
    shiftSubTab,
    viewingShiftSummary,
    requestedHistoryShiftId,
    onCloseRoute,
    qe.open,
    handoverDrawerOpen,
  ]);

  // Initialise form state before children render whenever cached status changes.
  const [initializedStatusData, setInitializedStatusData] = useState<typeof statusQ.data>(null);
  const statusData = statusQ.data;
  if (statusData && selectedStation && statusData !== initializedStatusData) {
    setInitializedStatusData(statusData);

    const refreshedShift =
      statusData.activeShifts.find((shift: { id: string }) => shift.id === activeShift?.id) ??
      statusData.activeShifts[0];
    if (refreshedShift?.businessDate && !openFormVisible) {
      setBusinessDate(refreshedShift.businessDate);
      setPreserveNextShiftDate(false);
    }

    if (!prefillFromCancel && selectedPlanId === null && !openFormVisible) {
      if (statusData.templates) {
        const templates: Array<{ id: string }> = statusData.templates;
        setSelectedTemplateId((prev: string) =>
          templates.some((t) => t.id === prev) ? prev : (templates[0]?.id ?? ''),
        );
      }
      setStaffAssignments(seedStaffAssignments(idleDispensers));
      setSkippedDuIds(new Set());
      setTerminalAssignments([]);
    }
    if (statusData.nozzles && !openFormVisible) {
      setInitialReadings(
        statusData.nozzles.map((nz: any) => ({
          nozzleId: nz.id,
          openingReading: Number(nz.currentReading),
        })),
      );
    }
  }

  const handleOpenShift = async (values: OpenShiftFormValues) => {
    if (!selectedStation) return;
    try {
      setIsOpening(true);
      setOpenRefusal(null);
      setBusinessDate(values.businessDate);
      setSelectedTemplateId(values.shiftTemplateId);
      const payload: any = {
        stationId: selectedStation.id,
        shiftTemplateId: values.shiftTemplateId,
        businessDate: values.businessDate,
        ...(selectedPlanId ? { planId: selectedPlanId } : {}),
        ...buildOpenShiftAssignments(
          staffAssignments.filter(
            (a) => !busyResources?.duIds[a.duId] && !busyResources?.attendantIds[a.userId],
          ),
          terminalAssignments.filter(
            (t) => !busyResources?.terminalIds[t.terminalId] && !busyResources?.duIds[t.duId],
          ),
          new Set([...skippedDuIds].filter((id) => !busyResources?.duIds[id])),
        ),
      };

      // If no last shift exists, send the manual override initial readings
      if (!data.lastShift) {
        const idleNozzleIds = new Set(
          (data.nozzles ?? [])
            .filter(
              (n: { duId: string }) => !busyResources?.duIds[n.duId] && !skippedDuIds.has(n.duId),
            )
            .map((n: { id: string }) => n.id),
        );
        payload.initialReadings = initialReadings.filter((r) => idleNozzleIds.has(r.nozzleId));
      }

      openShiftKeys.current ??= officeSubmitKeys.session(`shift:open:${selectedStation.id}`);
      const result = await sendKeyed(openShiftKeys.current, payload, (key) =>
        shiftService.openShift(payload, { idempotencyKey: key }),
      );
      setSelectedShiftId(result.shift.id);
      // The open is saved: report it now; the workspace refreshes in the
      // background (caching rule 6) and the new shift shows when it lands.
      showOpenForm(false);
      setAwaitingOpenedShift(true);
      toast.success('Shift opened.');
      refresh(
        () => loadShiftStatus({ throwOnError: true }).finally(() => setAwaitingOpenedShift(false)),
        'Shift opened.',
      );
    } catch (err: any) {
      const noRate = noRateRefusal(err);
      if (noRate) {
        // Said beside Open shift, where the form's own check says it; the
        // rates this screen read were out of date, so read them again.
        setOpenRefusal({ message: noRate, at: Date.now() });
        void qc.invalidateQueries({ queryKey: queryKeys.pricing(selectedStation.id) });
        void qc.invalidateQueries({ queryKey: queryKeys.pricingHistory(selectedStation.id) });
      } else {
        toast.error(withNextStep(err.message, 'Check the form and open the shift again.'), {
          title: 'Shift not opened',
        });
      }
    } finally {
      setIsOpening(false);
    }
  };

  const handleStaffAssignmentChange = (duId: string, userId: string) => {
    setStaffAssignments((prev) => {
      const current = prev.find((assignment) => assignment.duId === duId);
      if (!current) return [...prev, { duId, userId, openingFloat: 0 }];
      return prev.map((a) => (a.duId === duId ? { ...a, userId } : a));
    });
  };

  const handleOpeningFloatChange = (duId: string, openingFloat: number) => {
    setStaffAssignments((prev) => prev.map((a) => (a.duId === duId ? { ...a, openingFloat } : a)));
  };

  const handleToggleDuRunning = (duId: string, running: boolean) => {
    setSkippedDuIds((prev) => {
      const next = new Set(prev);
      if (running) next.delete(duId);
      else next.add(duId);
      return next;
    });
    if (!running) {
      const cleared = clearDuFromSetup(duId, staffAssignments, terminalAssignments);
      setStaffAssignments(cleared.assignments);
      setTerminalAssignments(cleared.terminalLinks);
    }
  };

  const handleToggleAllIdleDus = (running: boolean) => {
    if (running) {
      setSkippedDuIds((prev) => {
        const next = new Set(prev);
        for (const du of idleDispensers) next.delete(du.id);
        return next;
      });
      return;
    }
    setSkippedDuIds((prev) => {
      const next = new Set(prev);
      for (const du of idleDispensers) next.add(du.id);
      return next;
    });
    let nextAssignments = staffAssignments;
    let nextTerminals = terminalAssignments;
    for (const du of idleDispensers) {
      const cleared = clearDuFromSetup(du.id, nextAssignments, nextTerminals);
      nextAssignments = cleared.assignments;
      nextTerminals = cleared.terminalLinks;
    }
    setStaffAssignments(nextAssignments);
    setTerminalAssignments(nextTerminals);
  };

  const handleTerminalAssignmentChange = (terminalId: string, duId: string) => {
    if (!duId) {
      setTerminalAssignments((prev) => prev.filter((t) => t.terminalId !== terminalId));
      return;
    }
    setTerminalAssignments((prev) => [
      ...prev.filter((t) => t.terminalId !== terminalId),
      { terminalId, duId },
    ]);
  };
  const handleToggleTerminal = (terminalId: string, included: boolean) => {
    handleToggleAllSharedTerminals([terminalId], included);
  };
  const handleToggleAllSharedTerminals = (terminalIds: string[], included: boolean) => {
    const target = new Set(terminalIds);
    if (included) {
      setTerminalAssignments((prev) => [
        ...prev.filter((t) => !target.has(t.terminalId)),
        ...terminalIds.map((terminalId) => ({ terminalId, duId: '' })),
      ]);
    } else {
      setTerminalAssignments((prev) => prev.filter((t) => !target.has(t.terminalId)));
    }
  };

  const handleInitialReadingChange = (nozzleId: string, openingReading: number) => {
    setInitialReadings((prev) =>
      prev.map((r) => (r.nozzleId === nozzleId ? { ...r, openingReading } : r)),
    );
  };

  // Handovers in flight or refused, and whether the shift's money is still
  // to be confirmed by the refresh (#606).
  const handoverWrites = useHandoverWrites(activeShift?.id ?? null);
  const money = useShiftMoneyState(handoverWrites, stationId, statusQ);
  const retryMoney = () => runTask(statusQ.refetch(), 'Could not refresh the shift.');
  // The live board and the close page read the shift status (#606 review): a
  // failed status read shows in their Data Section with Retry. After a
  // Handover, that failure is the inline "Couldn't confirm the drawer totals ·
  // Retry" instead, with the figures held as Saving…, so the section is kept.
  const statusSectionQ =
    money === 'unconfirmed' ? { ...statusQ, isError: false, error: null } : statusQ;

  const startClose = () => {
    setSelectedSubTab('today');
    clearNavIntent();
    flow.startClose();
  };

  if (!selectedStation) {
    return (
      <p className="p-6 text-[13px] text-ink-muted">
        Please select a station to manage operational shifts.
      </p>
    );
  }

  // The status payload is untyped; LiveShiftView reads it through `LiveShift`.
  const lastShift = data?.lastShift ?? null;
  const lastShiftSummary = data?.lastShiftSummary ?? null;
  const isZeroState = activeShift?.isZeroState === true;
  const principal = principalFor(userRole);
  const canPlanShifts = can(principal, 'shifts.plan');
  const canOpenShifts = can(principal, 'shifts.open');
  const canEditSetup = activeShift
    ? isZeroState
      ? canAny(principal, ['shifts.open', 'shifts.editActive'])
      : can(principal, 'shifts.editActive')
    : false;
  const canCancelShift = !!activeShift && isZeroState && can(principal, 'shifts.open');

  const handleReopenWithSnapshot = (snapshot: CancelledShiftSetupSnapshot) => {
    setPrefillFromCancel(true);
    setSelectedPlanId(null);
    openShiftKeys.current = null;
    setOpenRefusal(null);
    setSelectedTemplateId(snapshot.shiftTemplateId);
    setBusinessDate(snapshot.businessDate);
    setPreserveNextShiftDate(true);

    const assignByDu = new Map(snapshot.staffAssignments.map((a) => [a.duId, a]));
    const dispensersList = (data?.dispensers ?? []) as Array<{ id: string }>;
    const mergedAssignments = dispensersList.map((du) => {
      const prev = assignByDu.get(du.id);
      return {
        duId: du.id,
        userId: prev?.userId ?? '',
        openingFloat: prev?.openingFloat ?? 0,
      };
    });
    for (const prev of snapshot.staffAssignments) {
      if (!mergedAssignments.some((a) => a.duId === prev.duId)) {
        mergedAssignments.push({
          duId: prev.duId,
          userId: prev.userId,
          openingFloat: prev.openingFloat,
        });
      }
    }
    setStaffAssignments(mergedAssignments);
    const assignedSnapshotDuIds = new Set(snapshot.staffAssignments.map((a) => a.duId));
    setSkippedDuIds(
      new Set(dispensersList.filter((du) => !assignedSnapshotDuIds.has(du.id)).map((du) => du.id)),
    );

    setTerminalAssignments(
      snapshot.terminalLinks.map((link) => ({
        terminalId: link.terminalId,
        duId: link.duId ?? '',
      })),
    );

    setSelectedSubTab('today');
    setOpenFormVisible(true);
  };
  const shiftScreenState: 'idle' | 'active' | 'closing' = activeShift
    ? flow.inProgress
      ? 'closing'
      : 'active'
    : 'idle';

  const viewLastShiftSummary = lastShiftSummary
    ? () => {
        setViewHistoryShiftId(lastShiftSummary.shiftId);
        setShiftSubTab('history');
      }
    : null;

  const openHandover = (assignment: StaffAssignmentInput) =>
    runTask(handleOpenHandoverDrawer(assignment), 'Could not open the handover.');

  const viewShiftSummary = (shiftId: string) => {
    setViewHistoryShiftId(shiftId);
    setShiftSubTab('history');
    goRoute(ROUTES.shifts);
  };
  const dismissCloseResult = (result: PendingTankDipWorkflow) => {
    flow.dismissOutcome(result);
    setViewingShiftSummary(false);
  };

  // The attendant's product cash, counted in one Drawer only (#419).
  const selectedProductCash =
    activeShift && selectedHandoverAssignment
      ? handoverProductCash({
          assignments: activeShift.staffAssignments || [],
          userId: selectedHandoverAssignment.userId,
          duId: selectedHandoverAssignment.duId,
          productCash: Number(
            (activeShift.staffAssignments || []).find(
              (sa: any) => sa.userId === selectedHandoverAssignment.userId,
            )?.attributed?.merchandiseCash ?? 0,
          ),
        })
      : null;

  const handoverDrawer =
    activeShift && selectedHandoverAssignment ? (
      <HandoverDrawer
        isOpen={handoverDrawerOpen}
        onClose={() => {
          setHandoverDrawerOpen(false);
          setSelectedHandoverAssignment(null);
        }}
        shiftId={activeShift.id}
        stationId={stationId}
        canSetMrp={can(principalFor(userRole), 'products.manage')}
        userId={selectedHandoverAssignment.userId}
        userName={selectedHandoverAssignment.userName}
        duId={selectedHandoverAssignment.duId}
        duCode={selectedHandoverAssignment.duCode || selectedHandoverAssignment.duName}
        nozzles={activeShift.nozzleReadings.filter(
          (nr: any) => nr.duId === selectedHandoverAssignment.duId,
        )}
        terminals={(activeShift.terminalLinks || []).filter(
          (t: any) => t.duId === selectedHandoverAssignment.duId || t.duId == null,
        )}
        stationHasConfiguredTerminals={(data?.terminals || []).length > 0}
        merchandiseCash={selectedProductCash?.productCash ?? 0}
        productCashCountedIn={selectedProductCash?.countedIn ?? null}
        openingFloat={Number(
          (activeShift.staffAssignments || []).find(
            (sa: any) =>
              sa.userId === selectedHandoverAssignment.userId &&
              sa.duId === selectedHandoverAssignment.duId,
          )?.openingFloat ?? 0,
        )}
        canEditSetup={canEditSetup}
        isZeroState={isZeroState}
        shiftStaffAssignments={activeShift.staffAssignments || []}
        merchandiseNonCash={(() => {
          const a = (activeShift.staffAssignments || []).find(
            (sa: any) => sa.userId === selectedHandoverAssignment.userId,
          )?.attributed;
          return Number(a?.merchandiseCard ?? 0) + Number(a?.merchandiseUpi ?? 0);
        })()}
        creditSales={
          (activeShift.staffAssignments || []).find(
            (sa: any) =>
              sa.userId === selectedHandoverAssignment.userId &&
              sa.duId === selectedHandoverAssignment.duId,
          )?.creditSales ||
          selectedHandoverAssignment.creditSales ||
          []
        }
        omcSales={
          (activeShift.staffAssignments || []).find(
            (sa: any) =>
              sa.userId === selectedHandoverAssignment.userId &&
              sa.duId === selectedHandoverAssignment.duId,
          )?.omcSales ||
          selectedHandoverAssignment.omcSales ||
          []
        }
        onCreditChanged={async () => {
          await loadShiftStatus({ throwOnError: true });
        }}
        existingHandover={activeShift.handovers?.find(
          (h: any) =>
            h.userId === selectedHandoverAssignment.userId &&
            h.duId === selectedHandoverAssignment.duId,
        )}
        onSaveSuccess={() => {}}
      />
    ) : null;

  // ── Close shift page (#534): `/shifts/<id>/close` ──────────────────────────
  // An outcome left on Live shift (a reload with tank dips still to save) is
  // the close page's final state, as the old screen replaced Live shift.
  const closePage =
    closeRoute ??
    (shiftSubTab === 'today' && flow.strayOutcome
      ? { shiftId: flow.strayOutcome.lastClosedShiftId, step: 'done' as const }
      : null);
  if (closePage) {
    const view = flow.viewFor(closePage);
    if (view.kind === 'outcome') {
      const result = view.outcome;
      return (
        <ShiftCloseSuccess
          result={result}
          shiftName={result.shiftName}
          tankDips={result.tankDips}
          onSaveTankDips={() => flow.saveTankDips(result)}
          onDiscardTankDips={flow.discardTankDips}
          onStartNext={() => {
            setSelectedTemplateId(result.nextTemplateId);
            setBusinessDate(result.businessDate);
            setPreserveNextShiftDate(true);
            dismissCloseResult(result);
            setSelectedSubTab('today');
            showOpenForm(true);
            goRoute(ROUTES.shifts);
          }}
          onViewSummary={() => {
            dismissCloseResult(result);
            viewShiftSummary(result.lastClosedShiftId);
          }}
          onBack={() => {
            dismissCloseResult(result);
            flow.leave();
          }}
        />
      );
    }
    if (view.kind === 'close' && activeShift) {
      const f = flow.figures;
      return (
        <>
          <CloseShiftPage
            key={activeShift.id}
            shift={activeShift}
            activeShifts={activeShifts}
            onSwitchShift={(id) => {
              selectShift(id);
              flow.setConfirmWarningsChecked(false);
              goRoute(shiftCloseRoute(id, 'cash'), { replace: true });
            }}
            currentBusinessDate={currentBusinessDate}
            timeZone={stationSettings.timezone}
            step={view.step}
            onStepChange={flow.setStep}
            onBack={flow.leave}
            queries={[inventoryStatusQ, shiftTxQ, statusSectionQ]}
            groups={nozzleGroups(activeShift, {
              now,
              timeZone: stationSettings.timezone,
              dayStartsAt: stationSettings.business_day_starts_at,
            })}
            readingErrors={f.readingErrors}
            tanks={inventoryStatusQ.data ?? []}
            drawerRows={f.drawerRows}
            drawerTotal={f.drawerTotal}
            onOpenHandover={openHandover}
            cashLines={f.cashLines}
            productCashOutside={f.productCashOutside}
            productCashBreakdown={f.productCashBreakdown}
            dropDrawers={f.dropDrawers}
            canRecordDrops={f.canRecordDrops}
            draft={flow.draft}
            onDraftChange={flow.updateDraft}
            hasHandovers={f.hasHandovers}
            attendantVariance={f.attendantVariance}
            warnings={f.warnings}
            confirmWarningsChecked={flow.confirmWarningsChecked}
            onConfirmWarningsChange={flow.setConfirmWarningsChecked}
            isClosing={flow.isClosing}
            onConfirmClose={(save) => runTask(flow.closeShift(save), 'Could not close the shift.')}
            handoverWrites={handoverWrites}
            money={money}
            onRetryMoney={retryMoney}
          />
          {handoverDrawer}
        </>
      );
    }
    // Loading, or a shift that is not open (closed, another shift) or a role
    // that cannot close: say so, with the way back.
    return (
      <PageFrame
        route={ROUTES.shifts}
        title="Close shift"
        back={{ label: 'Live shift', href: `#${ROUTES.shifts}`, onClick: flow.leave }}
      >
        <DataSection
          title="shift status"
          query={statusQ}
          shape="cards"
          placeholderHeight={320}
          enabled
        >
          <EmptyState
            title={mayClose ? 'This shift is not open' : 'Your role cannot close shifts'}
            description={
              mayClose
                ? 'It may already be closed. Its Shift Summary is in History.'
                : 'An Owner, Manager or Staff member closes the shift.'
            }
            action={
              <div className="flex gap-2">
                {mayClose && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => viewShiftSummary(closePage.shiftId)}
                  >
                    View shift summary
                  </Button>
                )}
                <Button variant="primary" size="sm" onClick={flow.leave}>
                  Back to Live shift
                </Button>
              </div>
            }
          />
        </DataSection>
      </PageFrame>
    );
  }

  if (shiftSubTab === 'today' && viewingShiftSummary && lastShiftSummary) {
    return (
      <ShiftSummaryView
        shiftSummary={lastShiftSummary}
        canReopen={data?.canReopenLastShift}
        gracePeriodExpiresAt={data?.gracePeriodExpiresAt}
        shiftStatus={lastShift?.status}
        station={selectedStation}
        onReopenSuccess={() => {
          setViewingShiftSummary(false);
          refresh(() => loadShiftStatus({ throwOnError: true }), 'Shift reopened.');
        }}
        onBack={() => setViewingShiftSummary(false)}
      />
    );
  }

  const handleOpenFromPlan = (plan: ShiftPlanWithAssignments) => {
    setPrefillFromCancel(false);
    setSelectedPlanId(plan.id);
    openShiftKeys.current = null;
    setOpenRefusal(null);
    setSelectedTemplateId(plan.shiftTemplateId);
    setBusinessDate(plan.businessDate);
    setPreserveNextShiftDate(true);

    const assignByDu = new Map(plan.assignments.map((a) => [a.duId, a]));
    const dispensersList = (data?.dispensers ?? []) as Array<{ id: string }>;
    const mergedAssignments = dispensersList.map((du) => {
      const planned = assignByDu.get(du.id);
      return {
        duId: du.id,
        userId: planned?.userId ?? '',
        openingFloat: 0,
      };
    });
    for (const planned of plan.assignments) {
      if (!mergedAssignments.some((a) => a.duId === planned.duId)) {
        mergedAssignments.push({
          duId: planned.duId,
          userId: planned.userId,
          openingFloat: 0,
        });
      }
    }
    setStaffAssignments(mergedAssignments);
    setSkippedDuIds(
      new Set(
        dispensersList
          .filter((du) => !assignByDu.has(du.id) && !busyResources?.duIds[du.id])
          .map((du) => du.id),
      ),
    );
    setTerminalAssignments(
      plan.terminalLinks.map((link) => ({
        terminalId: link.terminalId,
        duId: link.duId ?? '',
      })),
    );

    setShiftSubTab('today');
    setOpenFormVisible(true);
  };

  const handleSkipUpNextPlan = async (plan: ShiftPlanWithAssignments) => {
    setSkippingPlanId(plan.id);
    try {
      await skipPlanMutation.mutateAsync({
        planId: plan.id,
        body: { status: 'SKIPPED' },
      });
      toast.success('Shift plan skipped.');
    } catch (err: unknown) {
      toast.error(
        err instanceof Error && err.message ? err.message : 'Could not skip shift plan.',
        { title: 'Skip failed' },
      );
    } finally {
      setSkippingPlanId(null);
    }
  };

  const primary =
    openFormVisible || shiftSubTab === 'planning'
      ? null
      : activeShift
        ? mayClose
          ? {
              label:
                shiftScreenState === 'closing'
                  ? 'Continue close'
                  : activeShifts.length > 1
                    ? `Close ${activeShift.templateName}`
                    : 'Close shift',
              icon: 'lock' as const,
              onClick: startClose,
            }
          : null
        : data && canOpenShifts
          ? {
              label: 'Open shift',
              icon: 'play' as const,
              onClick: () => {
                setSelectedPlanId(null);
                setShiftSubTab('today');
                showOpenForm(true);
              },
            }
          : null;

  const idleDispenserLabels = busyResources
    ? idleDispensers.map(
        (du) => dispenserLabel({ duCode: du.code, duName: du.name }) ?? 'Dispenser',
      )
    : [];
  const canOpenIdle =
    canWorkLiveShift &&
    shiftSubTab !== 'planning' &&
    !openFormVisible &&
    !awaitingOpenedShift &&
    activeShifts.length > 0 &&
    idleDispenserLabels.length > 0 &&
    canOpenShifts;
  const idleSummary =
    idleDispenserLabels.length <= 2
      ? `${idleDispenserLabels.join(', ')} idle`
      : `${idleDispenserLabels.length} dispensers idle`;

  const isMultiShift = activeShifts.length > 1;
  const liveShiftTabs: TabItem[] = !canWorkLiveShift
    ? []
    : isMultiShift
      ? activeShifts.map((shift) => {
          const state = liveShiftState(
            shift,
            now,
            stationSettings.timezone,
            stationSettings.business_day_starts_at,
          );
          const duText =
            Array.isArray(shift.duCodes) && shift.duCodes.length > 0
              ? shift.duCodes.join(', ')
              : null;
          return {
            id: `shift:${shift.id}`,
            // The Shift Label tells apart two open shifts of the same template.
            label: `${shift.templateName} · ${shiftDisplayLabel({ ...shift, shiftId: shift.id })}`,
            concept: 'live-shift' as const,
            badge: (
              <span className="inline-flex items-center gap-1.5">
                <Dot size="sm" tone={state === 'shift-past-end' ? 'warning' : 'success'} />
                {state === 'shift-past-end' && <span className="sr-only">Past end</span>}
                {duText && <span className="text-[12px] font-normal text-ink-muted">{duText}</span>}
              </span>
            ),
          };
        })
      : [
          {
            id: 'today',
            label: 'Live shift',
            concept: 'live-shift' as const,
            badge: activeShift ? 'shift-live' : undefined,
          },
        ];

  const tabs: TabItem[] = [
    ...liveShiftTabs,
    {
      id: 'business-day',
      label: 'Business days',
      concept: 'business-days',
      dividerBefore: isMultiShift && canWorkLiveShift,
    },
    { id: 'history', label: 'History', concept: 'history' },
    ...(canViewPlanning
      ? [{ id: 'planning', label: 'Planning', concept: 'planning' as const }]
      : []),
  ];

  const activeTabId =
    shiftSubTab === 'today' && isMultiShift && activeShift
      ? `shift:${activeShift.id}`
      : shiftSubTab;

  const historyTab = (
    <ShiftHistoryTab
      selectedStation={selectedStation}
      userRole={userRole}
      viewShiftId={requestedHistoryShiftId}
      onClearViewShiftId={clearRequestedHistoryShiftId}
      onOpenShift={setViewHistoryShiftId}
    />
  );
  // An open Shift Summary is a page of its own (#535), with its back link to
  // History, so it renders outside this page's frame and tabs.
  if (shiftSubTab === 'history' && requestedHistoryShiftId) return historyTab;

  return (
    <>
      <PageFrame
        route={ROUTES.shifts}
        subtitle={`${selectedStation.name} · Business day ${formatShortDay(
          activeShift?.businessDate ?? currentBusinessDate,
        )}`}
        actions={
          <ShiftsHeaderActions
            productSale={activeShift ? productSaleAction : null}
            officeRecords={officeRecordActions}
            primary={primary}
            showHotkeys={shiftSubTab === 'today' && !!activeShift}
          />
        }
        tabs={
          <Tabs
            id={TABS_ID}
            aria-label="Shift views"
            className="no-print"
            activeId={activeTabId}
            onChange={(id) => {
              if (id.startsWith('shift:')) {
                clearNavIntent();
                selectShift(id.slice('shift:'.length));
              } else {
                setShiftSubTab(id as 'today' | 'business-day' | 'history' | 'planning');
              }
            }}
            tabs={tabs}
            trailing={
              canOpenIdle ? (
                <Button
                  variant="secondary"
                  size="xs"
                  leftIcon={<Icon name="plus" size="xs" aria-hidden="true" />}
                  title={`${idleDispenserLabels.join(', ')} idle`}
                  onClick={() => {
                    setSelectedPlanId(null);
                    setBusinessDate(currentBusinessDate);
                    setShiftSubTab('today');
                    showOpenForm(true);
                  }}
                >
                  Open shift · {idleSummary}
                </Button>
              ) : undefined
            }
          />
        }
      >
        <div {...tabPanelProps(TABS_ID, activeTabId)}>
          {shiftSubTab === 'business-day' && (
            <BusinessDayTab
              selectedStation={selectedStation}
              userRole={userRole}
              activeBusinessDayId={activeShift?.businessDayId ?? null}
              requestedBusinessDate={requestedBusinessDayDate}
              onBusinessDateSelected={() => setRequestedBusinessDayDate(null)}
              openPastDaysRequested={intentOpenPastDays}
              onOpenPastDaysConsumed={() => {
                setSelectedSubTab('business-day');
                clearNavIntent();
              }}
              onNavigate={onNavigate}
            />
          )}
          {shiftSubTab === 'history' && historyTab}
          {shiftSubTab === 'planning' && (
            <ShiftPlanningTab
              stationId={selectedStation.id}
              currentBusinessDate={currentBusinessDate}
              dayStartsAt={stationClock.dayStartsAt}
              canPlan={canPlanShifts}
              canOpen={canOpenShifts}
              onOpenFromPlan={handleOpenFromPlan}
            />
          )}
          {shiftSubTab === 'today' && (
            <DataSection
              title="shift status"
              query={statusSectionQ}
              shape="cards"
              placeholderHeight={420}
              enabled
            >
              {!openFormVisible && !awaitingOpenedShift && (
                <UpNextPlanStrip
                  plans={upNextQ.data?.plans}
                  currentBusinessDate={currentBusinessDate}
                  isError={upNextQ.isError}
                  onRetry={() => void upNextQ.refetch()}
                  canOpen={canOpenShifts}
                  canPlan={canPlanShifts}
                  skippingPlanId={skippingPlanId}
                  onOpenFromPlan={handleOpenFromPlan}
                  onSkipPlan={(plan) => void handleSkipUpNextPlan(plan)}
                  onViewRoster={() => setShiftSubTab('planning')}
                />
              )}
              {activeShift && !openFormVisible && !awaitingOpenedShift ? (
                <LiveShiftView
                  shift={activeShift}
                  stationId={stationId}
                  timeZone={stationSettings.timezone}
                  dayStartsAt={stationSettings.business_day_starts_at}
                  currentBusinessDate={currentBusinessDate}
                  cashDeclared={flow.figures.cashLines.cashDeclared}
                  before={beforeHandovers}
                  closing={shiftScreenState === 'closing'}
                  canClose={mayClose}
                  onOpenHandover={openHandover}
                  onStartClose={startClose}
                  onViewLastSummary={viewLastShiftSummary}
                  onEditSetup={canEditSetup ? () => setEditSetupOpen(true) : null}
                  onCancelShift={canCancelShift ? () => setCancelShiftOpen(true) : null}
                  handoverWrites={handoverWrites}
                  money={money}
                  onRetryMoney={retryMoney}
                  canSetMrp={can(principalFor(userRole), 'products.manage')}
                />
              ) : awaitingOpenedShift ? (
                <Skeleton aria-label="Loading the new shift" height={420} />
              ) : openFormVisible && data ? (
                <section className="flex flex-col gap-3" aria-label="Open a shift">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[14px] font-semibold text-ink-strong">Open a shift</h2>
                    <Button variant="ghost" size="sm" onClick={() => showOpenForm(false)}>
                      Cancel
                    </Button>
                  </div>
                  <OpenShiftForm
                    lastShift={lastShift}
                    lastShiftSummary={lastShiftSummary}
                    stationId={selectedStation.id}
                    templates={data.templates}
                    dispensers={data.dispensers}
                    staff={data.staff}
                    nozzles={data.nozzles}
                    terminals={data.terminals}
                    busyResources={busyResources}
                    activeShifts={activeShifts}
                    terminalAssignments={terminalAssignments}
                    onTerminalAssignmentChange={handleTerminalAssignmentChange}
                    onToggleTerminal={handleToggleTerminal}
                    onToggleAllSharedTerminals={handleToggleAllSharedTerminals}
                    selectedTemplateId={selectedTemplateId}
                    businessDate={businessDate}
                    currentBusinessDate={currentBusinessDate}
                    staffAssignments={staffAssignments}
                    onStaffAssignmentChange={handleStaffAssignmentChange}
                    onOpeningFloatChange={handleOpeningFloatChange}
                    skippedDuIds={skippedDuIds}
                    onToggleDuRunning={handleToggleDuRunning}
                    onToggleAllIdleDus={handleToggleAllIdleDus}
                    initialReadings={initialReadings}
                    onInitialReadingChange={handleInitialReadingChange}
                    isOpening={isOpening}
                    onSubmit={handleOpenShift}
                    clock={stationClock}
                    canChangePrice={can(principalFor(userRole), 'pricing.change')}
                    openRefusal={openRefusal}
                  />
                </section>
              ) : (
                <IdleShiftView
                  dayQuery={todayQ}
                  day={todayFigures}
                  lastShift={lastShift}
                  lastShiftId={lastShiftSummary?.shiftId ?? lastShift?.id ?? null}
                  lastVariance={
                    lastShiftSummary?.snapshotData?.cashVariance != null
                      ? Number(lastShiftSummary.snapshotData.cashVariance)
                      : null
                  }
                  timeZone={stationSettings.timezone}
                  onViewLastSummary={viewLastShiftSummary}
                />
              )}
            </DataSection>
          )}
        </div>
      </PageFrame>

      {handoverDrawer}
      {activeShift && canEditSetup && (
        <EditShiftSetupDrawer
          isOpen={editSetupOpen}
          onClose={() => setEditSetupOpen(false)}
          stationId={stationId}
          shift={activeShift}
          dispensers={data?.dispensers ?? []}
          staff={data?.staff ?? []}
          terminals={data?.terminals ?? []}
          busyResources={busyResources}
          lastShift={lastShift}
          lastShiftSummary={lastShiftSummary}
        />
      )}
      {activeShift && canCancelShift && (
        <CancelShiftDrawer
          isOpen={cancelShiftOpen}
          onClose={() => setCancelShiftOpen(false)}
          stationId={stationId}
          shiftId={activeShift.id}
          templateName={activeShift.templateName}
          onCancelled={() => {
            setCancelShiftOpen(false);
          }}
          onReopenWithSnapshot={handleReopenWithSnapshot}
        />
      )}
    </>
  );
};
