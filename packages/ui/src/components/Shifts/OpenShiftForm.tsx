import React, { useId, useMemo, useState } from 'react';
import { cn } from '../../pump-ds/lib/cn.js';
import { Controller } from 'react-hook-form';
import { Info, Play } from 'lucide-react';
import {
  Panel,
  Button,
  Chip,
  DatePickerButton,
  Form,
  Icon,
  SectionHeader,
} from '../../pump-ds/index.js';
import { Field, Select, NumberInput } from '../primitives/Field.js';
import { InfoTip } from '../primitives/InfoTip.js';
import { Switch } from '../primitives/Toggle.js';
import { formatBusinessDate, inr } from '../../utils/format.js';
import type { BusinessDayStatusItem } from '../../services/cloud.js';
import { businessDateSettings, compareByDispenserThenNozzle, dispenserLabel } from '@pump/shared';
import {
  createOpenShiftFormSchema,
  type OpenShiftFormValues,
  type BusyShiftResources,
} from '@pump/shared';
import { ShiftBusinessDateContext } from './ShiftBusinessDateContext.js';
import { useZodForm } from '../../forms/useZodForm.js';
import { mutationKeys, useBusinessDayStatus } from '../../query/hooks.js';
import { useWriteStates } from '../../query/pendingWrites.js';
import { Banner } from '../primitives/Banner.js';
import { ChangePriceDrawer } from '../StationSetup/PricingDrawers.js';
import { useFuelPriceRows } from '../StationSetup/useFuelPriceRows.js';
import {
  fuelPriceWriteKey,
  unconfirmedAttempt,
  type FuelPriceAttempt,
  type FuelPriceRow,
} from '../StationSetup/fuelPriceRows.js';
import { ShiftRatesPanel } from './ShiftRatesPanel.js';
import {
  fuelsBlockingOpen,
  plannedShiftWindow,
  rateChangeWarning,
  scheduledChangesDuringShift,
  type ShiftTemplateTimes,
} from './shiftRates.js';
import { openingFloatWarning, previousShiftFloatForDu } from './openShiftSetupModel.js';

interface OpenShiftFormProps {
  lastShift: any;
  /** Stored summary of the previous shift, used for the opening-float typo warning (#841). */
  lastShiftSummary?: any;
  stationId: string;
  templates: any[];
  dispensers: any[];
  staff: any[];
  nozzles: any[];
  terminals: any[];
  busyResources?: BusyShiftResources;
  /** Open shifts currently running at this station, used to label busy dispensers. */
  activeShifts?: Array<{ id: string; templateName: string }>;
  terminalAssignments: { terminalId: string; duId: string }[];
  onTerminalAssignmentChange: (terminalId: string, duId: string) => void;
  onToggleTerminal?: (terminalId: string, included: boolean) => void;
  onToggleAllSharedTerminals?: (terminalIds: string[], included: boolean) => void;
  selectedTemplateId: string;
  businessDate: string;
  currentBusinessDate: string;
  staffAssignments: { userId: string; duId: string; openingFloat: number }[];
  onStaffAssignmentChange: (duId: string, userId: string) => void;
  /** Opening Float per dispenser Drawer (ADR 0005). */
  onOpeningFloatChange: (duId: string, openingFloat: number) => void;
  /** In-service dispensers explicitly marked off for this shift (#848). */
  skippedDuIds?: ReadonlySet<string>;
  /** Toggle a dispenser ON (running this shift) or OFF (off this shift) (#848). */
  onToggleDuRunning?: (duId: string, running: boolean) => void;
  /** Bulk-toggle all idle dispensers ON or OFF for this shift. */
  onToggleAllIdleDus?: (running: boolean) => void;
  initialReadings: { nozzleId: string; openingReading: number }[];
  onInitialReadingChange: (nozzleId: string, value: number) => void;
  isOpening: boolean;
  onSubmit: (values: OpenShiftFormValues) => void | Promise<unknown>;
  /** The station clock: the shift's planned window and its rates' times (#619). */
  clock?: { timeZone: string; dayStartsAt: string };
  /** Whether "Change price" is offered beside each rate (Owner, Manager). */
  canChangePrice?: boolean;
  /**
   * The server's refusal of the last open for a fuel without a rate (#630),
   * and when it came. Shown until the rates are read again: from then on the
   * form's own check says the same, from fresher rates.
   */
  openRefusal?: { message: string; at: number } | null;
}

/** Without a station clock: the default zone and Day Start. */
const DEFAULT_CLOCK = businessDateSettings(undefined);

const sectionNote = 'mb-3 text-[12px] text-ink-muted';

/** The dispenser fields this form reads. Narrower than the API row on purpose. */
interface DispenserOption {
  id: string;
  code?: string | null;
  name?: string | null;
}

/** The terminal fields this form reads. */
interface TerminalOption {
  id: string;
  label: string;
  supportsCard?: boolean | null;
  supportsUpi?: boolean | null;
}

/** The staff fields this form reads. `email` distinguishes a back-office user. */
interface StaffOption {
  id: string;
  fullName: string;
  email?: string | null;
  role?: string | null;
}

/** "POS A (Card + UPI)" — the rails matter when deciding which pump it belongs to. */
function terminalLabel(term: TerminalOption): string {
  const rails = [term.supportsCard ? 'Card' : null, term.supportsUpi ? 'UPI' : null]
    .filter(Boolean)
    .join(' + ');
  return `${term.label}${rails ? ` (${rails})` : ''}`;
}

/**
 * One dispenser unit's assignment: the attendant accountable for it this
 * shift, and the POS terminals that sit with them.
 *
 * Grouped per dispenser because that is the unit the operator actually thinks
 * in — "who is on pump 2 and which POS is with them". Two flat lists, one of
 * attendants and one of terminals, made that mapping something they had to
 * hold in their head while reading down both (#223).
 *
 * `role="group"` rather than a bare panel: these are related form controls,
 * and the dispenser's label is the only thing that tells two otherwise
 * identical "Attendant" selects apart — for a screen reader and for a test.
 */
const DispenserAssignmentCard: React.FC<{
  du: DispenserOption;
  dispensers: DispenserOption[];
  staff: StaffOption[];
  terminals: TerminalOption[];
  busyResources?: BusyShiftResources;
  assignedUserId: string;
  openingFloat: number;
  previousFloat?: number | null;
  isRunning?: boolean;
  onToggleRunning?: (duId: string, running: boolean) => void;
  terminalAssignments: { terminalId: string; duId: string }[];
  onStaffAssignmentChange: (duId: string, userId: string) => void;
  onOpeningFloatChange: (duId: string, openingFloat: number) => void;
  onTerminalAssignmentChange: (terminalId: string, duId: string) => void;
}> = ({
  du,
  dispensers,
  staff,
  terminals,
  busyResources,
  assignedUserId,
  openingFloat,
  previousFloat = null,
  isRunning = true,
  onToggleRunning,
  terminalAssignments,
  onStaffAssignmentChange,
  onOpeningFloatChange,
  onTerminalAssignmentChange,
}) => {
  const floatWarning = openingFloatWarning(openingFloat, previousFloat);
  const label = dispenserLabel({ duCode: du.code, duName: du.name }) ?? du.code ?? du.name ?? '';
  const duIdOf = (terminalId: string) =>
    terminalAssignments.find((t) => t.terminalId === terminalId)?.duId ?? '';
  const mine = terminals.filter(
    (term) => duIdOf(term.id) === du.id && !busyResources?.terminalIds[term.id],
  );
  const attachable = terminals.filter(
    (term) => duIdOf(term.id) !== du.id || !!busyResources?.terminalIds[term.id],
  );
  const nameOfDu = (duId: string) => {
    const other = dispensers.find((d) => d.id === duId);
    return other ? dispenserLabel({ duCode: other.code, duName: other.name }) : null;
  };

  return (
    <Panel
      title={label}
      role="group"
      aria-label={label}
      action={
        onToggleRunning ? (
          <Switch
            id={`running-${du.id}`}
            checked={isRunning}
            label={isRunning ? 'Running this shift' : 'Off this shift'}
            onChange={(e) => onToggleRunning(du.id, e.target.checked)}
          />
        ) : undefined
      }
    >
      {!isRunning ? (
        <p className="m-0 text-[12px] text-ink-muted">
          Off this shift — no attendant, float, or nozzle readings will be recorded for this pump.
        </p>
      ) : (
        <>
          {/* `htmlFor` + `id` are not decoration here: every card renders an
              identically-labelled "Attendant" select, so without the association
              the dispenser's name is the only thing distinguishing them and
              nothing carries it to the control. */}
          <Field label="Attendant" htmlFor={`attendant-${du.id}`}>
            <Select
              id={`attendant-${du.id}`}
              value={assignedUserId}
              onChange={(e) => onStaffAssignmentChange(du.id, e.target.value)}
            >
              <option value="">— Unassigned —</option>
              {staff?.map((u) => (
                <option key={u.id} value={u.id} disabled={!!busyResources?.attendantIds[u.id]}>
                  {u.fullName}
                  {u.role ? ` (${u.role})` : ''}
                  {busyResources?.attendantIds[u.id]
                    ? ` — In Shift ${busyResources.attendantIds[u.id].shiftLabel}`
                    : ''}
                </option>
              ))}
            </Select>
          </Field>
          {assignedUserId && (
            <Field label="Opening float (₹)" htmlFor={`float-${du.id}`}>
              <NumberInput
                id={`float-${du.id}`}
                min="0"
                // Blank for 0/unset so the operator types into an empty box; submit
                // still sends 0 (#302).
                value={Number.isFinite(openingFloat) && openingFloat !== 0 ? openingFloat : ''}
                placeholder="0"
                invalid={openingFloat < 0}
                onChange={(e) => {
                  const v = e.target.value === '' ? 0 : Number(e.target.value);
                  onOpeningFloatChange(du.id, Number.isFinite(v) && v >= 0 ? v : 0);
                }}
              />
              {floatWarning && (
                <span
                  role="status"
                  data-testid={`float-warning-${du.id}`}
                  className="mt-1 block text-[12px] text-warning-fg"
                >
                  {floatWarning}
                </span>
              )}
            </Field>
          )}

          {terminals && terminals.length > 0 && (
            <div className="mt-2.5">
              {mine.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {mine.map((term) => (
                    <Chip
                      key={term.id}
                      size="sm"
                      tone="info"
                      variant="soft"
                      // Detaching returns it to the shift-wide pool, which is where
                      // an unassigned POS lives — it is never removed from the shift.
                      onRemove={() => onTerminalAssignmentChange(term.id, '')}
                      removeLabel={`Detach ${term.label} from ${label}`}
                    >
                      {terminalLabel(term)}
                    </Chip>
                  ))}
                </div>
              )}
              <Field label="Attach POS" htmlFor={`attach-pos-${du.id}`}>
                <Select
                  id={`attach-pos-${du.id}`}
                  value=""
                  onChange={(e) => {
                    if (e.target.value) onTerminalAssignmentChange(e.target.value, du.id);
                  }}
                >
                  <option value="">
                    {mine.length > 0 ? '— Attach another POS —' : '— No POS attached —'}
                  </option>
                  {attachable.map((term) => {
                    // A POS already on another pump is offered, but never silently:
                    // moving it is one step, and the option says where it is now.
                    const owner = busyResources?.terminalIds[term.id];
                    const heldBy = nameOfDu(duIdOf(term.id));
                    return (
                      <option key={term.id} value={term.id} disabled={!!owner}>
                        {terminalLabel(term)}
                        {owner
                          ? ` — In Shift ${owner.shiftLabel}`
                          : heldBy
                            ? ` — on ${heldBy}`
                            : ''}
                      </option>
                    );
                  })}
                </Select>
              </Field>
            </div>
          )}
        </>
      )}
    </Panel>
  );
};

/**
 * Idle-state form for opening a new operational shift: template + opening cash float,
 * optional staff→dispenser assignment, and first-run nozzle opening readings.
 * Extracted from ShiftsManagement (presentational; state lives in the parent).
 */
export const OpenShiftForm: React.FC<OpenShiftFormProps> = ({
  lastShift,
  lastShiftSummary,
  stationId,
  templates,
  dispensers,
  staff,
  nozzles,
  terminals,
  busyResources,
  activeShifts,
  terminalAssignments,
  onTerminalAssignmentChange,
  onToggleTerminal,
  onToggleAllSharedTerminals,
  selectedTemplateId,
  businessDate,
  currentBusinessDate,
  staffAssignments,
  onStaffAssignmentChange,
  onOpeningFloatChange,
  skippedDuIds,
  onToggleDuRunning,
  onToggleAllIdleDus,
  initialReadings,
  onInitialReadingChange,
  isOpening,
  onSubmit,
  clock = DEFAULT_CLOCK,
  canChangePrice = false,
  openRefusal = null,
}) => {
  /**
   * Terminals on no dispenser. They keep their own panel rather than vanishing:
   * a POS shared across pumps is a real configuration, and a station with no
   * dispensers configured at all still has to see its terminals.
   */
  const sharedTerminals = useMemo(() => {
    // "Not on a dispenser that exists", not merely "has no duId". A stale
    // assignment naming a dispenser that is no longer configured matches
    // neither a card's list nor this one, so the terminal would render
    // nowhere at all while still being submitted with that stale link. The
    // old flat panel was immune by construction — it listed every terminal
    // unconditionally — so the invariant has to be stated here instead.
    const knownDuIds = new Set((dispensers ?? []).map((du: any) => du.id));
    return (terminals ?? []).filter((term: TerminalOption) => {
      if (busyResources?.terminalIds[term.id]) return true;
      const duId = terminalAssignments.find((t) => t.terminalId === term.id)?.duId;
      return !duId || !knownDuIds.has(duId);
    });
  }, [dispensers, terminals, terminalAssignments, busyResources]);

  /**
   * Running dispensers being offered with nobody on them.
   *
   * Skipped dispensers (explicitly toggled "Off this shift") are excluded from
   * this check and will receive no nozzle readings on the shift (#848). At
   * least one in-service dispenser must stay running.
   */
  const idleDispensers = useMemo(
    () => (dispensers ?? []).filter((du: DispenserOption) => !busyResources?.duIds[du.id]),
    [dispensers, busyResources],
  );
  const busyDispensers = useMemo(
    () => (dispensers ?? []).filter((du: DispenserOption) => !!busyResources?.duIds[du.id]),
    [dispensers, busyResources],
  );
  const activeDispensers = useMemo(
    () => idleDispensers.filter((du: DispenserOption) => !skippedDuIds?.has(du.id)),
    [idleDispensers, skippedDuIds],
  );
  const allIdleRunning =
    idleDispensers.length > 0 && activeDispensers.length === idleDispensers.length;
  const allDispensersOff = activeDispensers.length === 0;
  const unattendedDispensers = useMemo(
    () =>
      activeDispensers.filter((du: DispenserOption) => {
        const userId = staffAssignments.find((a) => a.duId === du.id)?.userId;
        return !userId || !!busyResources?.attendantIds[userId];
      }),
    [activeDispensers, staffAssignments, busyResources],
  );
  const activeNozzles = useMemo(
    () =>
      (nozzles ?? []).filter(
        (n: any) => !skippedDuIds?.has(n.duId) && !busyResources?.duIds[n.duId],
      ),
    [nozzles, skippedDuIds, busyResources],
  );
  const [customDateMode, setCustomDateMode] = useState(false);
  // The date the business-day query follows: whatever the operator picked, else
  // the prop. Derived rather than synced, so a new prop reaches the query
  // without an effect and a picked date is not overwritten by one.
  const [pickedBusinessDate, setPickedBusinessDate] = useState<string | null>(null);
  const queryBusinessDate = pickedBusinessDate ?? businessDate;

  const businessDayStatusQ = useBusinessDayStatus(stationId, queryBusinessDate);
  const businessDayState = businessDayStatusQ.isError
    ? 'UNAVAILABLE'
    : (businessDayStatusQ.data?.requestedState ?? 'UNKNOWN');
  const openBusinessDays: BusinessDayStatusItem[] = businessDayStatusQ.data?.openBusinessDays ?? [];
  const schema = createOpenShiftFormSchema(currentBusinessDate, businessDayState);
  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    trigger,
    formState: { errors },
  } = useZodForm<OpenShiftFormValues>(schema, {
    defaultValues: { shiftTemplateId: selectedTemplateId, businessDate },
    // React Hook Form syncs these from props, replacing three hand-rolled
    // setValue effects. `keepDirtyValues` leaves a field the operator has
    // already edited alone — which those effects could not express, so an
    // unrelated parent re-render used to overwrite a half-filled form.
    values: { shiftTemplateId: selectedTemplateId, businessDate },
    resetOptions: { keepDirtyValues: true },
  });
  const formTemplateId = watch('shiftTemplateId');
  const formBusinessDate = watch('businessDate');
  const selectedTemplate = templates.find((template: any) => template.id === formTemplateId);
  const knownOpenDate = openBusinessDays.some((day) => day.businessDate === formBusinessDate);
  const dateChoice = !customDateMode && knownOpenDate ? formBusinessDate : 'custom';
  const customDateHintId = useId();
  const futureDateId = useId();
  const futureDate = formBusinessDate > currentBusinessDate;

  // Rates for this shift (#619): each fuel's current price, which the shift
  // keeps for its whole life. A change scheduled inside the planned window
  // does not reach it; say so above Open shift.
  const fuels = useFuelPriceRows(stationId);
  const writes = useWriteStates(mutationKeys.fuelPrice(), fuelPriceWriteKey, stationId);
  const [changing, setChanging] = useState<{
    row: FuelPriceRow;
    attempt: FuelPriceAttempt | null;
  } | null>(null);
  const shiftTemplate = (templates as ShiftTemplateTimes[]).find((t) => t.id === formTemplateId);
  const changesDuringShift = useMemo(
    () =>
      scheduledChangesDuringShift(
        fuels.rows,
        shiftTemplate && formBusinessDate
          ? plannedShiftWindow(shiftTemplate, formBusinessDate, clock)
          : null,
        fuels.now,
      ),
    [fuels.rows, fuels.now, shiftTemplate, formBusinessDate, clock],
  );
  const changingDuringShift = useMemo(
    () => new Set(changesDuringShift.map((c) => c.productId)),
    [changesDuringShift],
  );
  // Fuels on a pump in service with no rate in effect block the open (#630).
  // Unknown until the rates load: the server decides, so nothing is blocked
  // on rates this screen has not read.
  const rateBlock = useMemo(
    () => (fuels.pricingQ.data ? fuelsBlockingOpen(activeNozzles, fuels.rows) : null),
    [fuels.pricingQ.data, fuels.rows, activeNozzles],
  );
  const withoutRate = useMemo(() => new Set(rateBlock?.productIds ?? []), [rateBlock]);
  const serverRefusal =
    openRefusal &&
    fuels.pricingQ.dataUpdatedAt <= openRefusal.at &&
    openRefusal.message !== rateBlock?.reason
      ? openRefusal.message
      : null;
  return (
    <div className="flex flex-col gap-4">
      {/* Main open-shift form */}
      <Form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
        <ShiftBusinessDateContext
          businessDate={formBusinessDate}
          currentBusinessDate={currentBusinessDate}
          scheduledStartTime={selectedTemplate?.startTime}
          scheduledEndTime={selectedTemplate?.endTime}
        />
        <Panel title="Shift details">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
            <Field label="Shift template" error={errors.shiftTemplateId?.message} required>
              <Select {...register('shiftTemplateId')} invalid={!!errors.shiftTemplateId}>
                {templates &&
                  templates.map((t: any) => (
                    <option key={t.id} value={t.id}>
                      {t.name} · Scheduled {t.startTime}–{t.endTime}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field
              label="Shift business date"
              labelAction={
                <InfoTip label="About shift business date" placement="bottom">
                  Known open Business Days are listed first. Choose Custom business date for another
                  eligible date.
                </InfoTip>
              }
            >
              <Select
                value={dateChoice}
                onChange={(e) => {
                  if (e.target.value === 'custom') {
                    setCustomDateMode(true);
                  } else {
                    setCustomDateMode(false);
                    setPickedBusinessDate(e.target.value);
                    setValue('businessDate', e.target.value, { shouldValidate: true });
                  }
                }}
              >
                {openBusinessDays.map((day) => (
                  <option
                    key={day.id}
                    value={day.businessDate}
                    disabled={day.businessDate > currentBusinessDate}
                  >
                    {formatBusinessDate(day.businessDate)} · Open
                    {day.businessDate > currentBusinessDate ? ' · Unavailable (future)' : ''}
                  </option>
                ))}
                <option value="custom">Custom business date</option>
              </Select>
            </Field>
            {dateChoice === 'custom' &&
              (() => {
                const isBlockedState =
                  businessDayState === 'CLOSED' || businessDayState === 'UNAVAILABLE';
                const customDateHint =
                  businessDayState === 'CLOSED'
                    ? 'Unavailable: this Business Day is closed. Choose an open or not-yet-created Business Date.'
                    : businessDayState === 'OPEN'
                      ? 'This Shift will attach to the existing open Business Day.'
                      : businessDayState === 'NOT_CREATED'
                        ? 'The Business Day will be created when this Shift opens.'
                        : businessDayState === 'UNAVAILABLE'
                          ? 'Business Day status is unavailable. Check the connection and retry.'
                          : 'Checking the Business Day lifecycle state.';
                return (
                  <Field
                    label="Custom business date"
                    labelAction={
                      !isBlockedState ? (
                        <InfoTip label="About custom business date" placement="bottom">
                          {customDateHint}
                        </InfoTip>
                      ) : undefined
                    }
                    messageId={isBlockedState || errors.businessDate ? customDateHintId : undefined}
                    error={errors.businessDate?.message}
                    hint={isBlockedState ? customDateHint : undefined}
                  >
                    <Controller
                      control={control}
                      name="businessDate"
                      render={({ field }) => (
                        <DatePickerButton
                          ref={field.ref}
                          variant="field"
                          aria-label="Custom business date"
                          aria-describedby={
                            futureDate
                              ? isBlockedState || errors.businessDate
                                ? `${customDateHintId} ${futureDateId}`
                                : futureDateId
                              : isBlockedState || errors.businessDate
                                ? customDateHintId
                                : undefined
                          }
                          value={field.value ?? ''}
                          max={currentBusinessDate}
                          invalid={!!errors.businessDate}
                          onBlur={field.onBlur}
                          onChange={(date) => {
                            setPickedBusinessDate(date);
                            field.onChange(date);
                            // Checked on each pick, as the native field was.
                            void trigger('businessDate');
                          }}
                        />
                      )}
                    />
                    {futureDate && (
                      <div id={futureDateId} className="mt-1.25 text-[12px] text-danger-fg">
                        Unavailable: future Business Dates cannot be used to open a Shift.
                      </div>
                    )}
                  </Field>
                );
              })()}
            <Field label="Opening cash (Σ floats)">
              <div className="py-1.5 font-mono">
                {inr(
                  staffAssignments
                    .filter((a) => a.userId && !skippedDuIds?.has(a.duId))
                    .reduce((sum, a) => sum + (a.openingFloat || 0), 0),
                )}
              </div>
            </Field>
          </div>
        </Panel>

        <ShiftRatesPanel
          rows={fuels.rows}
          query={[fuels.pricingQ, fuels.historyQ, fuels.productsQ]}
          timeZone={clock.timeZone}
          writes={writes}
          changingDuringShift={changingDuringShift}
          withoutRate={withoutRate}
          onChangePrice={
            canChangePrice
              ? (row) =>
                  setChanging({ row, attempt: unconfirmedAttempt(writes.get(row.productId)) })
              : undefined
          }
        />

        {!lastShift && activeNozzles.length > 0 && (
          <Panel title="Opening nozzle readings">
            <div className="mb-3 flex items-start gap-2 rounded-input bg-info-bg px-3 py-2.5 text-[12px] text-info-fg">
              <Info size={14} className="mt-0.25 shrink-0" />
              <span>
                <strong>First operational shift:</strong> no previous history for this station, so
                enter the initial opening readings for all nozzles.
              </span>
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3.5">
              {[...activeNozzles]
                .sort(compareByDispenserThenNozzle(dispenserLabel, (n: any) => n.name))
                .map((nz: any) => {
                  const initial = initialReadings.find((r) => r.nozzleId === nz.id);
                  return (
                    <Field
                      key={nz.id}
                      label={`Nozzle ${nz.name} — ${nz.productCode} (${nz.unit || 'L'})`}
                    >
                      <NumberInput
                        step="0.001"
                        min="0"
                        placeholder="0"
                        value={initial?.openingReading || ''}
                        onChange={(e) => onInitialReadingChange(nz.id, Number(e.target.value))}
                      />
                    </Field>
                  );
                })}
            </div>
          </Panel>
        )}

        {dispensers && dispensers.length > 0 && (
          // A plain section, not a Panel: each card below is already one, and
          // nesting draws a second bordered box inside the first.
          <section className="flex flex-col gap-3">
            <SectionHeader
              title="Dispenser assignment"
              titleAddon={
                <InfoTip label="About dispenser assignment" placement="bottom">
                  Who is on each pump, and which POS is with them. Every running pump needs an
                  attendant — toggle a healthy pump off if it is closed for this shift.
                </InfoTip>
              }
              trailing={
                idleDispensers.length > 1 && onToggleAllIdleDus ? (
                  <>
                    <span className="text-[12px] text-ink-muted">
                      {activeDispensers.length} of {idleDispensers.length}{' '}
                      {busyDispensers.length > 0 ? 'idle ' : ''}selected
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() => onToggleAllIdleDus(!allIdleRunning)}
                    >
                      {allIdleRunning
                        ? 'Deselect all'
                        : busyDispensers.length > 0
                          ? 'Select all idle'
                          : 'Select all'}
                    </Button>
                  </>
                ) : busyDispensers.length > 0 && idleDispensers.length === 1 ? (
                  <span className="text-[12px] text-ink-muted">1 idle dispenser available</span>
                ) : undefined
              }
            />
            {busyDispensers.length > 0 && (
              <div
                role="region"
                aria-label="Already running in another shift"
                className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border-soft bg-surface-alt px-3 py-2 text-[12px]"
              >
                <span className="text-ink-muted">Already running</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {busyDispensers.map((du: DispenserOption) => {
                    const owner = busyResources?.duIds[du.id];
                    const ownerShift = activeShifts?.find((s) => s.id === owner?.shiftId);
                    const duName = dispenserLabel({ duCode: du.code, duName: du.name });
                    const shiftText = ownerShift
                      ? `${ownerShift.templateName} (${owner?.shiftLabel})`
                      : owner
                        ? `In Shift ${owner.shiftLabel}`
                        : 'In another shift';
                    return (
                      <Chip key={du.id} size="sm" tone="neutral" variant="outline">
                        <span className="font-semibold text-ink-strong">{duName}</span>
                        <span className="text-ink-muted">· {shiftText}</span>
                      </Chip>
                    );
                  })}
                </div>
              </div>
            )}
            {idleDispensers.length > 0 && (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
                {idleDispensers.map((du: DispenserOption) => (
                  <DispenserAssignmentCard
                    key={du.id}
                    du={du}
                    dispensers={dispensers}
                    staff={staff}
                    terminals={terminals}
                    busyResources={busyResources}
                    assignedUserId={
                      unattendedDispensers.includes(du)
                        ? ''
                        : (staffAssignments.find((a) => a.duId === du.id)?.userId ?? '')
                    }
                    openingFloat={staffAssignments.find((a) => a.duId === du.id)?.openingFloat ?? 0}
                    previousFloat={previousShiftFloatForDu(du.id, {
                      lastShift,
                      lastShiftSummary,
                      dispenserCount: dispensers.length,
                    })}
                    isRunning={!skippedDuIds?.has(du.id)}
                    onToggleRunning={onToggleDuRunning}
                    terminalAssignments={terminalAssignments}
                    onStaffAssignmentChange={onStaffAssignmentChange}
                    onOpeningFloatChange={onOpeningFloatChange}
                    onTerminalAssignmentChange={onTerminalAssignmentChange}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {sharedTerminals.length > 0 &&
          (() => {
            const selectableShared = sharedTerminals.filter(
              (term: TerminalOption) => !busyResources?.terminalIds[term.id],
            );
            const selectedSharedCount = selectableShared.filter((term: TerminalOption) =>
              terminalAssignments.some((t) => t.terminalId === term.id),
            ).length;
            const allSharedSelected =
              selectableShared.length > 0 && selectedSharedCount === selectableShared.length;
            const handleBulkShared = () => {
              const ids = selectableShared.map((t: TerminalOption) => t.id);
              if (onToggleAllSharedTerminals) {
                onToggleAllSharedTerminals(ids, !allSharedSelected);
              } else if (onToggleTerminal) {
                for (const id of ids) onToggleTerminal(id, !allSharedSelected);
              }
            };
            return (
              <Panel
                title="Shift-wide POS"
                titleAddon={
                  <InfoTip label="About shift-wide POS" placement="bottom">
                    Not tied to a pump. Select any shared terminals this shift will use — any
                    attendant can declare them at handover. Attach a POS to a dispenser above if
                    only that pump uses it.
                  </InfoTip>
                }
                action={
                  selectableShared.length > 1 && onToggleTerminal ? (
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] text-ink-muted tabular-nums">
                        {selectedSharedCount} of {selectableShared.length} selected
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={handleBulkShared}
                      >
                        {allSharedSelected ? 'Deselect all' : 'Select all'}
                      </Button>
                    </div>
                  ) : undefined
                }
                role="group"
                aria-label="Shift-wide POS"
              >
                <div className="flex flex-wrap gap-1.5">
                  {sharedTerminals.map((term: TerminalOption) => {
                    const owner = busyResources?.terminalIds[term.id];
                    const included = terminalAssignments.some((t) => t.terminalId === term.id);
                    if (!owner && onToggleTerminal) {
                      return (
                        <button
                          key={term.id}
                          type="button"
                          aria-pressed={included}
                          onClick={() => onToggleTerminal(term.id, !included)}
                          className={
                            included
                              ? 'inline-flex cursor-pointer items-center gap-1 rounded-chip border border-brand bg-brand/10 px-2.5 py-1 text-[12px] font-medium text-ink transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand'
                              : 'inline-flex cursor-pointer items-center gap-1 rounded-chip border border-border-soft bg-surface px-2.5 py-1 text-[12px] text-ink-muted transition-colors hover:bg-surface-alt hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand'
                          }
                        >
                          {included && (
                            <Icon
                              name="check"
                              size="xs"
                              className="text-brand"
                              aria-hidden="true"
                            />
                          )}
                          {terminalLabel(term)}
                        </button>
                      );
                    }
                    return (
                      <Chip key={term.id} size="sm" tone="neutral" variant="soft">
                        {terminalLabel(term)}
                        {owner ? ` — In Shift ${owner.shiftLabel}` : ''}
                      </Chip>
                    );
                  })}
                </div>
              </Panel>
            );
          })()}

        {changesDuringShift.length > 0 && (
          <Banner severity="warning">
            <span className="flex flex-col gap-1" data-testid="shift-rate-warning">
              {changesDuringShift.map((c) => (
                <span key={c.productId}>{rateChangeWarning(c, clock.timeZone)}</span>
              ))}
            </span>
          </Banner>
        )}

        <div className="flex items-center justify-end gap-3">
          {allDispensersOff && (
            <p role="alert" className={cn(sectionNote, 'mb-0 text-right')}>
              At least one dispenser must be running this shift.
            </p>
          )}
          {!allDispensersOff && unattendedDispensers.length > 0 && (
            <p
              // A blocking validation message: announced, and the only stable
              // handle on it — the text spans several nodes.
              role="alert"
              className={cn(sectionNote, 'mb-0 text-right')}
            >
              {/* Named, not counted: the operator has to know which card to go
                  back to, and on a wide grid "2 dispensers" does not say. */}
              {unattendedDispensers
                .map((du: any) => dispenserLabel({ duCode: du.code, duName: du.name }))
                .join(', ')}{' '}
              {unattendedDispensers.length === 1 ? 'needs an attendant' : 'need an attendant'} —
              assign one or toggle the pump off for this shift.
            </p>
          )}
          {(rateBlock || serverRefusal) && (
            <p
              // Blocking, like the attendant message: announced, and named so
              // the operator knows which rate to set.
              role="alert"
              data-testid="open-shift-rate-block"
              className="text-right text-[12px] text-danger-fg"
            >
              {serverRefusal ?? rateBlock?.reason}
            </p>
          )}
          <Button
            type="submit"
            variant="primary"
            size="md"
            loading={isOpening}
            disabled={
              formBusinessDate > currentBusinessDate ||
              businessDayState === 'CLOSED' ||
              businessDayState === 'UNKNOWN' ||
              businessDayState === 'UNAVAILABLE' ||
              allDispensersOff ||
              unattendedDispensers.length > 0 ||
              rateBlock != null
            }
            leftIcon={<Play className="fill-current" />}
          >
            Start shift operations
          </Button>
        </div>
      </Form>
      {changing && (
        // Outside the form: the drawer's own submit must never open the shift.
        <ChangePriceDrawer
          stationId={stationId}
          timeZone={clock.timeZone}
          fuels={fuels.rows}
          initial={changing.row}
          attempt={changing.attempt}
          onClose={() => setChanging(null)}
        />
      )}
    </div>
  );
};
