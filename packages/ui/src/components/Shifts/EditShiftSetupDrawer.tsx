import React, { useMemo, useState } from 'react';
import { dispenserLabel, type BusyShiftOwner, type BusyShiftResources } from '@pump/shared';
import { Drawer } from '../Drawer.js';
import { Banner } from '../primitives/Banner.js';
import { Field, NumberInput, Select, Textarea } from '../primitives/Field.js';
import { Checkbox, Switch } from '../primitives/Toggle.js';
import { Tooltip } from '../primitives/Tooltip.js';
import { useToast } from '../primitives/ToastProvider.js';
import { Button, Chip, Form, Icon, Panel, ToggleChip } from '../../pump-ds/index.js';
import { summarizeBusyTerminals, terminalLabel } from './ShiftWidePosPanel.js';
import { useUpdateOpenShiftSetupMutation } from '../../query/hooks.js';
import { useKeyedSave } from '../../office-records/useKeyedSave.js';
import type { UpdateOpenShiftSetupPayload } from '../../services/cloud.js';
import { formatQuantity, inr } from '../../utils/format.js';
import { clearDuFromSetup } from './openShiftAssignments.js';
import {
  changedOpeningReadings,
  describeReattribution,
  detectReassignments,
  editableFirstShiftReadings,
  findBlockedTerminals,
  formatOpeningReadingDraft,
  isNozzleReadingTouched,
  isTerminalMoveBlocked,
  openingFloatWarning,
  openingReadingEditError,
  previousShiftFloatForDu,
  type ActiveShiftAssignmentRow,
  type ShiftSetupNozzleReadingInput,
} from './openShiftSetupModel.js';

interface DispenserOption {
  id: string;
  code?: string | null;
  name?: string | null;
}

interface StaffOption {
  id: string;
  fullName: string;
  role?: string | null;
}

interface TerminalOption {
  id: string;
  label: string;
  supportsCard?: boolean | null;
  supportsUpi?: boolean | null;
}

interface TerminalLinkRow {
  terminalId: string;
  duId?: string | null;
  label?: string;
}

export interface EditShiftSetupDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  stationId: string | null;
  shift: {
    id: string;
    templateName?: string | null;
    isZeroState?: boolean;
    staffAssignments?: ActiveShiftAssignmentRow[] | null;
    terminalLinks?: TerminalLinkRow[] | null;
    handovers?: Array<{
      duId?: string | null;
      terminalEntries?: Array<{
        terminalId: string;
        duId?: string | null;
        cardAmount?: number | string | null;
        upiAmount?: number | string | null;
      }> | null;
    }> | null;
    nozzleReadings?: ShiftSetupNozzleReadingInput[] | null;
  };
  dispensers: DispenserOption[];
  staff: StaffOption[];
  terminals: TerminalOption[];
  busyResources?: BusyShiftResources;
  lastShift?: any;
  lastShiftSummary?: any;
  onSaved?: () => void;
}

export const EditShiftSetupDrawer: React.FC<EditShiftSetupDrawerProps> = (props) =>
  props.isOpen ? <EditShiftSetupDrawerBody key={props.shift.id} {...props} /> : null;

const EditShiftSetupDrawerBody: React.FC<EditShiftSetupDrawerProps> = ({
  onClose,
  stationId,
  shift,
  dispensers,
  staff,
  terminals,
  busyResources,
  lastShift,
  lastShiftSummary,
  onSaved,
}) => {
  const toast = useToast();
  const updateSetup = useUpdateOpenShiftSetupMutation(stationId);
  const saveSetup = useKeyedSave(`shifts:setup:${shift.id}`);
  const isZeroState = shift.isZeroState === true;
  const formId = `edit-shift-setup-${shift.id}`;
  const otherShiftLabel = (owner?: BusyShiftOwner) =>
    owner && owner.shiftId !== shift.id ? owner.shiftLabel : null;

  const currentAssignments = useMemo<ActiveShiftAssignmentRow[]>(
    () => shift.staffAssignments ?? [],
    [shift.staffAssignments],
  );
  const currentTerminalLinks = useMemo<TerminalLinkRow[]>(
    () => shift.terminalLinks ?? [],
    [shift.terminalLinks],
  );

  // Merge active dispensers list with any DU already present on current assignments.
  const duList = useMemo<DispenserOption[]>(() => {
    const byId = new Map<string, DispenserOption>();
    for (const d of dispensers) byId.set(d.id, d);
    for (const a of currentAssignments) {
      if (!byId.has(a.duId)) byId.set(a.duId, { id: a.duId, code: a.duCode, name: a.duName });
    }
    return [...byId.values()];
  }, [dispensers, currentAssignments]);

  const [assignments, setAssignments] = useState(() =>
    duList.map((du) => {
      const existing = currentAssignments.find((a) => a.duId === du.id);
      return {
        duId: du.id,
        userId: existing?.userId ?? '',
        openingFloat: Number(existing?.openingFloat ?? 0) || 0,
      };
    }),
  );

  // Track which in-service DUs are running this shift (#848).
  // Previously skipped DUs start OFF; currently assigned DUs start ON.
  const [runningByDu, setRunningByDu] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const du of duList) {
      map[du.id] = currentAssignments.some((a) => a.duId === du.id);
    }
    return map;
  });

  const [terminalLinks, setTerminalLinks] = useState<Array<{ terminalId: string; duId: string }>>(
    () => currentTerminalLinks.map(({ terminalId, duId }) => ({ terminalId, duId: duId ?? '' })),
  );

  const [openingDrafts, setOpeningDrafts] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const r of shift.nozzleReadings ?? []) {
      if (r.nozzleId && r.hasPriorClosedShift === false) {
        map[r.nozzleId] = formatOpeningReadingDraft(r.openingReading);
      }
    }
    return map;
  });

  const [reason, setReason] = useState('');
  const [reattributeConfirmed, setReattributeConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);

  const staffNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of staff) map.set(u.id, u.fullName);
    for (const a of currentAssignments) {
      if (a.userId && a.userName && !map.has(a.userId)) map.set(a.userId, a.userName);
    }
    return map;
  }, [staff, currentAssignments]);

  const blockedTerminals = useMemo(
    () => findBlockedTerminals(currentTerminalLinks, shift.handovers),
    [currentTerminalLinks, shift.handovers],
  );

  // DUs with recorded activity (handover, sales, or touched readings) cannot be turned off (#848).
  const activeActivityReasonByDu = useMemo(() => {
    const map = new Map<string, string>();
    for (const du of duList) {
      const existing = currentAssignments.find((a) => a.duId === du.id);
      if (!existing) continue;
      const hasHandover = shift.handovers?.some((h) => h.duId === du.id) ?? false;
      const hasActivity = (existing.activity?.totalCount ?? 0) > 0;
      const hasDirtyReading = (shift.nozzleReadings ?? []).some(
        (r) =>
          r.duId === du.id &&
          (Number(r.closingReading ?? 0) !== Number(r.openingReading ?? 0) ||
            Number(r.testingVolume ?? 0) !== 0),
      );
      if (hasHandover || hasActivity || hasDirtyReading) {
        map.set(du.id, 'Has recorded activity this shift');
      }
    }
    return map;
  }, [duList, currentAssignments, shift.handovers, shift.nozzleReadings]);

  const activeDus = useMemo(
    () => duList.filter((du) => runningByDu[du.id] !== false),
    [duList, runningByDu],
  );
  const activeAssignments = useMemo(
    () => assignments.filter((a) => runningByDu[a.duId] !== false),
    [assignments, runningByDu],
  );
  const allDusOff = duList.length > 0 && activeDus.length === 0;

  const handedOverDuIds = useMemo(
    () => new Set((shift.handovers ?? []).map((h) => h.duId).filter((id): id is string => !!id)),
    [shift.handovers],
  );
  const activeDuIdSet = useMemo(() => new Set(activeDus.map((du) => du.id)), [activeDus]);
  const editableOpenings = useMemo(
    () => editableFirstShiftReadings(shift.nozzleReadings, activeDuIdSet),
    [shift.nozzleReadings, activeDuIdSet],
  );
  const openingErrors = useMemo(() => {
    const map: Record<string, string> = {};
    for (const r of editableOpenings) {
      if (!r.nozzleId) continue;
      const errMsg = openingReadingEditError(r, openingDrafts[r.nozzleId] ?? '', handedOverDuIds);
      if (errMsg) map[r.nozzleId] = errMsg;
    }
    return map;
  }, [editableOpenings, openingDrafts, handedOverDuIds]);
  const hasOpeningErrors = Object.keys(openingErrors).length > 0;
  const hasHandoverForEditableOpening = editableOpenings.some(
    (r) => !!r.duId && handedOverDuIds.has(r.duId),
  );
  const pendingOpeningChanges = useMemo(
    () => changedOpeningReadings(editableOpenings, openingDrafts),
    [editableOpenings, openingDrafts],
  );

  const pendingReassignments = useMemo(
    () => detectReassignments(currentAssignments, activeAssignments, staffNameById),
    [currentAssignments, activeAssignments, staffNameById],
  );

  const unattendedDus = useMemo(
    () => activeDus.filter((du) => !assignments.find((a) => a.duId === du.id)?.userId),
    [activeDus, assignments],
  );

  const totalOpeningCash = activeAssignments
    .filter((a) => a.userId)
    .reduce((sum, a) => sum + (a.openingFloat || 0), 0);

  const handleToggleRunning = (duId: string, running: boolean) => {
    setRunningByDu((prev) => ({ ...prev, [duId]: running }));
    if (!running) {
      const cleared = clearDuFromSetup(duId, assignments, terminalLinks);
      setAssignments(cleared.assignments);
      setTerminalLinks(cleared.terminalLinks);
    }
    setReattributeConfirmed(false);
    setError(null);
  };

  const handleStaffChange = (duId: string, userId: string) => {
    setAssignments((prev) => prev.map((a) => (a.duId === duId ? { ...a, userId } : a)));
    setReattributeConfirmed(false);
    setError(null);
  };

  const handleFloatChange = (duId: string, raw: string) => {
    const value = raw === '' ? 0 : Number(raw);
    setAssignments((prev) =>
      prev.map((a) =>
        a.duId === duId
          ? { ...a, openingFloat: Number.isFinite(value) && value >= 0 ? value : 0 }
          : a,
      ),
    );
    setError(null);
  };

  const handleTerminalChange = (terminalId: string, duId: string | null) => {
    setTerminalLinks((prev) => {
      const otherLinks = prev.filter((link) => link.terminalId !== terminalId);
      return duId === null ? otherLinks : [...otherLinks, { terminalId, duId }];
    });
    setError(null);
  };

  const duNameOf = (duId: string) => {
    const match = duList.find((d) => d.id === duId);
    return match ? dispenserLabel({ duCode: match.code, duName: match.name }) : null;
  };

  const currentDuOf = (terminalId: string): string | null =>
    currentTerminalLinks.find((l) => l.terminalId === terminalId)?.duId ?? null;

  const terminalDuOf = (terminalId: string) =>
    terminalLinks.find((l) => l.terminalId === terminalId)?.duId ?? '';

  const sharedTerminals = useMemo(() => {
    const knownDuIds = new Set(duList.map((d) => d.id));
    return terminals.filter((term) => {
      const duId = terminalLinks.find((l) => l.terminalId === term.id)?.duId;
      return !duId || !knownDuIds.has(duId);
    });
  }, [duList, terminals, terminalLinks]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setReasonError(null);

    if (allDusOff) {
      setError('At least one dispenser must remain active on this shift.');
      return;
    }

    if (unattendedDus.length > 0) {
      setError('Every running dispenser must have an assigned attendant.');
      return;
    }

    const trimmedReason = reason.trim();
    if (!isZeroState && !trimmedReason) {
      setReasonError('A reason is required once the shift has recorded activity.');
      return;
    }

    if (hasOpeningErrors) {
      setError('Fix the highlighted opening readings before saving.');
      return;
    }

    if (pendingReassignments.length > 0 && !reattributeConfirmed) {
      setError('Confirm re-attribution of existing records before saving.');
      return;
    }

    const payload: UpdateOpenShiftSetupPayload = {
      reason: trimmedReason || null,
      staffAssignments: activeAssignments.map((a) => ({
        duId: a.duId,
        userId: a.userId,
        openingFloat: a.openingFloat,
      })),
      terminalLinks: terminalLinks.map(({ terminalId, duId }) => ({
        terminalId,
        duId: duId || null,
      })),
      ...(pendingReassignments.length > 0 ? { reattributeRecords: true } : {}),
      ...(pendingOpeningChanges.length > 0 ? { openingReadings: pendingOpeningChanges } : {}),
    };

    try {
      await saveSetup(payload, (idempotencyKey) =>
        updateSetup.mutateAsync({
          shiftId: shift.id,
          payload,
          idempotencyKey,
          labels: { staffNames: staffNameById },
        }),
      );
      toast.success('Shift setup updated.');
      onSaved?.();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not update shift setup. Try again.');
    }
  };

  return (
    <Drawer
      isOpen
      onClose={onClose}
      title="Edit shift setup"
      subtitle={`${shift.templateName ?? 'Open shift'} · ${
        isZeroState ? 'No activity recorded yet' : 'Active shift — changes are audited'
      }`}
      widthVariant="wide"
      icon={<Icon name="edit" size="md" />}
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-[12px] text-ink-muted">
            Total float:{' '}
            <span className="font-mono font-medium tabular-nums text-ink-strong">
              {inr(totalOpeningCash)}
            </span>
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={updateSetup.isPending}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form={formId}
              variant="primary"
              size="sm"
              loading={updateSetup.isPending}
              disabled={
                updateSetup.isPending ||
                allDusOff ||
                unattendedDus.length > 0 ||
                hasOpeningErrors ||
                (pendingReassignments.length > 0 && !reattributeConfirmed)
              }
            >
              Save setup
            </Button>
          </div>
        </div>
      }
    >
      <Form id={formId} onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {error && <Banner severity="danger">{error}</Banner>}

        {duList.map((du) => {
          const duLabelText =
            dispenserLabel({ duCode: du.code, duName: du.name }) ?? du.code ?? du.name ?? '';
          const row = assignments.find((a) => a.duId === du.id);
          const openingFloat = row?.openingFloat ?? 0;
          const isRunning = runningByDu[du.id] !== false;
          const wasActive = currentAssignments.some((a) => a.duId === du.id);
          const activityBlock = activeActivityReasonByDu.get(du.id) ?? null;
          const isLastActive = isRunning && activeDus.length <= 1;
          const ownerLabel = otherShiftLabel(busyResources?.duIds[du.id]);
          const toggleDisabled = isRunning ? activityBlock !== null || isLastActive : !!ownerLabel;
          const toggleNote = activityBlock
            ? activityBlock
            : isLastActive
              ? 'At least one dispenser must stay active'
              : null;
          const prevFloat = previousShiftFloatForDu(du.id, {
            lastShift,
            lastShiftSummary,
            dispenserCount: duList.length,
          });
          const floatWarning = openingFloatWarning(openingFloat, prevFloat);

          const mine = terminals.filter((t) => terminalDuOf(t.id) === du.id);
          const attachable = terminals.filter(
            (t) =>
              terminalDuOf(t.id) !== du.id && !otherShiftLabel(busyResources?.terminalIds[t.id]),
          );
          const hasOtherShiftPos = terminals.some(
            (t) => !!otherShiftLabel(busyResources?.terminalIds[t.id]),
          );
          const noAttachablePos = attachable.length === 0;

          return (
            <Panel
              key={du.id}
              title={duLabelText}
              role="group"
              aria-label={duLabelText}
              action={
                <Switch
                  id={`setup-running-${du.id}`}
                  checked={isRunning}
                  disabled={toggleDisabled}
                  label={isRunning ? 'Running this shift' : 'Off this shift'}
                  onChange={(e) => handleToggleRunning(du.id, e.target.checked)}
                />
              }
            >
              {toggleNote && <p className="mb-2.5 mt-0 text-[12px] text-ink-muted">{toggleNote}</p>}
              {ownerLabel && (
                <Chip size="sm" tone="neutral" variant="soft">
                  In Shift {ownerLabel}
                </Chip>
              )}

              {!isRunning ? (
                !ownerLabel && (
                  <p className="m-0 text-[12px] text-ink-muted">
                    {wasActive
                      ? 'Off this shift — untouched nozzle readings will be removed when saved.'
                      : 'Off this shift — toggle on to assign an attendant and seed opening readings.'}
                  </p>
                )
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Attendant" htmlFor={`setup-attendant-${du.id}`}>
                      <Select
                        id={`setup-attendant-${du.id}`}
                        value={row?.userId ?? ''}
                        onChange={(e) => handleStaffChange(du.id, e.target.value)}
                      >
                        <option value="">— Unassigned —</option>
                        {staff.map((u) => {
                          const owner = otherShiftLabel(busyResources?.attendantIds[u.id]);
                          return (
                            <option key={u.id} value={u.id} disabled={!!owner}>
                              {u.fullName}
                              {u.role ? ` (${u.role})` : ''}
                              {owner && ` — In Shift ${owner}`}
                            </option>
                          );
                        })}
                      </Select>
                    </Field>
                    <Field label="Opening float (₹)" htmlFor={`setup-float-${du.id}`}>
                      <NumberInput
                        id={`setup-float-${du.id}`}
                        min="0"
                        value={
                          Number.isFinite(openingFloat) && openingFloat !== 0 ? openingFloat : ''
                        }
                        placeholder="0"
                        onChange={(e) => handleFloatChange(du.id, e.target.value)}
                      />
                      {floatWarning && (
                        <span className="mt-1 block text-[12px] text-warning-fg">
                          {floatWarning}
                        </span>
                      )}
                    </Field>
                  </div>

                  {terminals.length > 0 && (
                    <div className="mt-3 border-t border-border-soft pt-3">
                      {mine.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-1.5">
                          {mine.map((term) => {
                            const detachBlocked = isTerminalMoveBlocked(
                              term.id,
                              currentDuOf(term.id),
                              null,
                              blockedTerminals,
                            );
                            if (detachBlocked) {
                              return (
                                <Tooltip
                                  key={term.id}
                                  content="Clear card/UPI entries on the saved handover before detaching or moving this terminal."
                                >
                                  <span className="inline-flex">
                                    <Chip size="sm" tone="info" variant="soft">
                                      {terminalLabel(term)}
                                      <Icon
                                        name="lock"
                                        size="xs"
                                        className="ml-1 text-ink-muted"
                                        aria-label="Locked due to saved handover entries"
                                      />
                                    </Chip>
                                  </span>
                                </Tooltip>
                              );
                            }
                            return (
                              <Chip
                                key={term.id}
                                size="sm"
                                tone="info"
                                variant="soft"
                                onRemove={() => handleTerminalChange(term.id, '')}
                                removeLabel={`Detach ${term.label} from ${duLabelText}`}
                              >
                                {terminalLabel(term)}
                              </Chip>
                            );
                          })}
                        </div>
                      )}
                      <Field label="Attach POS" htmlFor={`setup-pos-${du.id}`}>
                        <Select
                          id={`setup-pos-${du.id}`}
                          value=""
                          disabled={noAttachablePos}
                          onChange={(e) => {
                            if (e.target.value) handleTerminalChange(e.target.value, du.id);
                          }}
                        >
                          <option value="">
                            {noAttachablePos
                              ? mine.length === 0 && hasOtherShiftPos
                                ? 'All POS in use by another shift'
                                : 'No other POS available'
                              : mine.length > 0
                                ? '— Attach another POS —'
                                : '— No POS attached —'}
                          </option>
                          {attachable.map((term) => {
                            const heldBy = duNameOf(terminalDuOf(term.id));
                            const moveBlocked = isTerminalMoveBlocked(
                              term.id,
                              currentDuOf(term.id),
                              du.id,
                              blockedTerminals,
                            );
                            return (
                              <option key={term.id} value={term.id} disabled={moveBlocked}>
                                {terminalLabel(term)}
                                {heldBy ? ` — on ${heldBy}` : ' — shared'}
                                {moveBlocked ? ' (clear handover entries first)' : ''}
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
        })}

        {sharedTerminals.length > 0 &&
          (() => {
            const selectableShared = sharedTerminals.filter(
              (term) => !otherShiftLabel(busyResources?.terminalIds[term.id]),
            );
            const busyGroups = summarizeBusyTerminals(sharedTerminals, busyResources, shift.id);
            return (
              <Panel title="Shift-wide (shared) POS" role="group" aria-label="Shift-wide POS">
                <p className="mb-2 text-[12px] text-ink-muted">
                  Shared terminals can be declared on any handover. Attach one to a dispenser above
                  to assign it exclusively.
                </p>
                <div className="flex flex-col gap-2">
                  {selectableShared.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {selectableShared.map((term) => {
                        const included = terminalLinks.some((link) => link.terminalId === term.id);
                        const hasHandoverEntries = blockedTerminals.has(term.id);
                        return (
                          <div key={term.id} className="flex items-center gap-1.5">
                            <ToggleChip
                              pressed={included}
                              disabled={hasHandoverEntries}
                              onClick={() => handleTerminalChange(term.id, included ? null : '')}
                            >
                              {terminalLabel(term)}
                            </ToggleChip>
                            {hasHandoverEntries && (
                              <Chip size="sm" tone="neutral" variant="soft">
                                Has saved handover entries
                              </Chip>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {busyGroups.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink-muted">
                      <span>
                        {selectableShared.length === 0
                          ? 'All POS terminals are in use'
                          : 'In use by another shift'}
                      </span>
                      {busyGroups.map((g) => (
                        <Chip key={g.shiftLabel} size="sm" tone="neutral" variant="soft">
                          {g.count} POS · Shift {g.shiftLabel}
                        </Chip>
                      ))}
                    </div>
                  )}
                </div>
              </Panel>
            );
          })()}

        {editableOpenings.length > 0 && (
          <Panel
            title="First-shift opening readings"
            role="group"
            aria-label="First-shift opening readings"
          >
            <p className="mb-3 mt-0 text-[12px] text-ink-muted">
              Include decimals (e.g. 755053.260). After this shift closes, future shifts carry
              forward each closing reading automatically.
              {hasHandoverForEditableOpening ? ' Saved handovers recalculate on save.' : ''}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {editableOpenings.map((reading) => {
                const nozzleId = reading.nozzleId!;
                const labelBase = [reading.nozzleName ?? 'Nozzle', reading.productCode]
                  .filter(Boolean)
                  .join(' — ');
                const unitLabel = reading.unit || 'L';
                const touched = isNozzleReadingTouched(reading, handedOverDuIds);
                const hint = touched
                  ? `Closing ${formatQuantity(Number(reading.closingReading ?? 0), unitLabel, { decimals: 3 })}${
                      Number(reading.testingVolume ?? 0) > 0
                        ? ` · Test ${formatQuantity(Number(reading.testingVolume), unitLabel, { decimals: 3 })}`
                        : ''
                    }`
                  : undefined;
                return (
                  <Field
                    key={nozzleId}
                    label={`${labelBase} (${unitLabel})`}
                    htmlFor={`setup-opening-${nozzleId}`}
                    hint={hint}
                    error={openingErrors[nozzleId]}
                  >
                    <NumberInput
                      id={`setup-opening-${nozzleId}`}
                      step="0.001"
                      min="0"
                      placeholder="0.000"
                      value={openingDrafts[nozzleId] ?? ''}
                      invalid={!!openingErrors[nozzleId]}
                      onChange={(e) => {
                        setOpeningDrafts((prev) => ({ ...prev, [nozzleId]: e.target.value }));
                        setError(null);
                      }}
                    />
                  </Field>
                );
              })}
            </div>
          </Panel>
        )}

        {pendingReassignments.length > 0 && (
          <Banner severity="warning" title="Existing records will be re-attributed">
            <div className="mt-1 flex flex-col gap-2">
              <ul className="m-0 list-disc pl-4">
                {pendingReassignments.map((r) => (
                  <li key={r.duId}>
                    <strong>{r.duLabel}:</strong> {describeReattribution(r)}
                  </li>
                ))}
              </ul>
              <Checkbox
                id={`confirm-reattribute-${shift.id}`}
                checked={reattributeConfirmed}
                onChange={(e) => {
                  setReattributeConfirmed(e.target.checked);
                  setError(null);
                }}
                label="I understand and confirm re-attributing these records"
              />
            </div>
          </Banner>
        )}

        <Field
          label="Reason"
          htmlFor={`setup-reason-${shift.id}`}
          required={!isZeroState}
          error={reasonError ?? undefined}
          hint={
            isZeroState
              ? 'Optional while no activity is recorded on this shift.'
              : 'Required because this shift already has recorded activity.'
          }
        >
          <Textarea
            id={`setup-reason-${shift.id}`}
            rows={2}
            placeholder={
              isZeroState
                ? 'Optional note (e.g. Fixed float typo)'
                : 'Why is this setup being changed? (e.g. Extra zero on opening float)'
            }
            value={reason}
            invalid={!!reasonError}
            onChange={(e) => {
              setReason(e.target.value);
              if (reasonError) setReasonError(null);
              setError(null);
            }}
          />
        </Field>
      </Form>
    </Drawer>
  );
};
