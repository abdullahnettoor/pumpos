import React, { useMemo, useState } from 'react';
import { z } from 'zod';
import {
  detectShiftPlanConflicts,
  dispenserLabel,
  isValidBusinessDate,
  type ShiftPlanConflictCandidate,
} from '@pump/shared';
import { Drawer } from '../Drawer.js';
import { Banner } from '../primitives/Banner.js';
import { Field, Select, Textarea } from '../primitives/Field.js';
import { useToast } from '../primitives/ToastProvider.js';
import {
  Button,
  Chip,
  DatePickerButton,
  Form,
  Icon,
  Panel,
  ToggleChip,
} from '../../pump-ds/index.js';
import { useZodForm } from '../../forms/useZodForm.js';
import { useKeyedSave } from '../../office-records/useKeyedSave.js';
import {
  useCreateShiftPlanMutation,
  useDeleteShiftPlanMutation,
  useUpdateShiftPlanMutation,
} from '../../query/hooks.js';
import type { ShiftPlanWithAssignments } from '../../services/cloud.js';
import { formatShortDay } from '../../utils/format.js';
import {
  buildConflictLookup,
  describeConflict,
  planStatusLabel,
  planStatusTone,
} from './shiftPlanningModel.js';

export interface ShiftPlanTemplateOption {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  isActive?: boolean;
}

export interface ShiftPlanDispenserOption {
  id: string;
  code?: string | null;
  name?: string | null;
  status?: string | null;
}

export interface ShiftPlanStaffOption {
  id: string;
  fullName: string;
  role?: string | null;
  isActive?: boolean;
}

export interface ShiftPlanTerminalOption {
  id: string;
  label: string;
  terminalCode?: string | null;
  supportsCard?: boolean | null;
  supportsUpi?: boolean | null;
  isActive?: boolean;
}

export interface ShiftPlanDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  stationId: string;
  plan: ShiftPlanWithAssignments | null;
  defaultDate: string;
  defaultTemplateId?: string;
  defaultDuId?: string;
  templates: readonly ShiftPlanTemplateOption[];
  dispensers: readonly ShiftPlanDispenserOption[];
  staff: readonly ShiftPlanStaffOption[];
  terminals: readonly ShiftPlanTerminalOption[];
  allPlans: readonly ShiftPlanWithAssignments[];
  dayStartsAt: string;
  canPlan: boolean;
  canOpen: boolean;
  onOpenFromPlan?: (plan: ShiftPlanWithAssignments) => void;
}

interface DraftRow {
  duId: string;
  userId: string;
  terminalIds: string[];
}

const formMetaSchema = z.object({
  shiftTemplateId: z.string().min(1, 'Select a shift template'),
  businessDate: z.string().refine(isValidBusinessDate, 'Select a valid business date'),
  notes: z.string().max(1000, 'Notes must be at most 1000 characters'),
});

type FormMetaValues = z.infer<typeof formMetaSchema>;

export const ShiftPlanDrawer: React.FC<ShiftPlanDrawerProps> = (props) => {
  if (!props.isOpen) return null;
  const formKey = props.plan
    ? `edit:${props.plan.id}`
    : `new:${props.defaultDate}:${props.defaultTemplateId ?? ''}:${props.defaultDuId ?? ''}`;
  return <ShiftPlanDrawerBody key={formKey} {...props} />;
};

function buildInitialRows(
  plan: ShiftPlanWithAssignments | null,
  dispensers: readonly ShiftPlanDispenserOption[],
  defaultDuId?: string,
): DraftRow[] {
  if (plan) {
    return plan.assignments.map((a) => ({
      duId: a.duId,
      userId: a.userId,
      terminalIds: plan.terminalLinks.filter((t) => t.duId === a.duId).map((t) => t.terminalId),
    }));
  }
  if (defaultDuId) {
    return [{ duId: defaultDuId, userId: '', terminalIds: [] }];
  }
  if (dispensers.length > 0) {
    return [{ duId: dispensers[0].id, userId: '', terminalIds: [] }];
  }
  return [];
}

function buildInitialSharedTerminals(plan: ShiftPlanWithAssignments | null): string[] {
  if (!plan) return [];
  return plan.terminalLinks.filter((t) => t.duId === null).map((t) => t.terminalId);
}

const ShiftPlanDrawerBody: React.FC<ShiftPlanDrawerProps> = ({
  onClose,
  stationId,
  plan,
  defaultDate,
  defaultTemplateId,
  defaultDuId,
  templates,
  dispensers,
  staff,
  terminals,
  allPlans,
  dayStartsAt,
  canPlan,
  canOpen,
  onOpenFromPlan,
}) => {
  const toast = useToast();
  const createMutation = useCreateShiftPlanMutation();
  const updateMutation = useUpdateShiftPlanMutation();
  const deleteMutation = useDeleteShiftPlanMutation();
  const saveKeyed = useKeyedSave(`shift-plan:create:${stationId}:${defaultDate}`);

  const activeTemplates = useMemo(() => templates.filter((t) => t.isActive !== false), [templates]);
  const initialTemplateId =
    plan?.shiftTemplateId ?? defaultTemplateId ?? activeTemplates[0]?.id ?? '';

  const isOpened = plan?.status === 'OPENED';
  const isSkipped = plan?.status === 'SKIPPED';
  const readOnly = !canPlan || isOpened;

  const {
    register,
    watch,
    setValue,
    handleSubmit,
    formState: { errors },
  } = useZodForm<FormMetaValues>(formMetaSchema, {
    defaultValues: {
      shiftTemplateId: initialTemplateId,
      businessDate: plan?.businessDate ?? defaultDate,
      notes: plan?.notes ?? '',
    },
  });

  const shiftTemplateId = watch('shiftTemplateId');
  const businessDate = watch('businessDate');

  const [rows, setRows] = useState<DraftRow[]>(() =>
    buildInitialRows(plan, dispensers, defaultDuId),
  );
  const [sharedTerminalIds, setSharedTerminalIds] = useState<string[]>(() =>
    buildInitialSharedTerminals(plan),
  );
  const [assignmentError, setAssignmentError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const selectedTemplate = useMemo(
    () =>
      templates.find((t) => t.id === shiftTemplateId) ??
      (plan && plan.shiftTemplateId === shiftTemplateId
        ? {
            id: plan.shiftTemplateId,
            name: plan.templateName,
            startTime: plan.startTime,
            endTime: plan.endTime,
          }
        : undefined),
    [templates, shiftTemplateId, plan],
  );

  // Live non-blocking overlap detection using the exact shared helper as the API.
  const draftConflicts = useMemo(() => {
    if (!selectedTemplate || !isValidBusinessDate(businessDate)) return [];
    const draftId = plan?.id ?? '__draft__';
    const assignedRows = rows.filter((r) => r.userId !== '' || r.duId !== '');
    const draftCandidate: ShiftPlanConflictCandidate = {
      id: draftId,
      stationId,
      businessDate,
      status: plan?.status === 'SKIPPED' ? 'SKIPPED' : 'PLANNED',
      templateName: selectedTemplate.name,
      startTime: selectedTemplate.startTime,
      endTime: selectedTemplate.endTime,
      assignments: assignedRows
        .filter((r) => r.userId !== '')
        .map((r) => ({ duId: r.duId, userId: r.userId })),
      terminalLinks: [
        ...assignedRows.flatMap((r) =>
          r.terminalIds.map((terminalId) => ({ terminalId, duId: r.duId })),
        ),
        ...sharedTerminalIds.map((terminalId) => ({ terminalId, duId: null })),
      ],
    };
    const others: ShiftPlanConflictCandidate[] = allPlans
      .filter((p) => p.id !== draftId)
      .map((p) => ({
        id: p.id,
        stationId: p.stationId,
        businessDate: p.businessDate,
        status: p.status,
        templateName: p.templateName,
        startTime: p.startTime,
        endTime: p.endTime,
        assignments: p.assignments.map((a) => ({ duId: a.duId, userId: a.userId })),
        terminalLinks: p.terminalLinks.map((t) => ({ terminalId: t.terminalId, duId: t.duId })),
      }));
    return detectShiftPlanConflicts([...others, draftCandidate], dayStartsAt).filter(
      (w) => w.planId === draftId,
    );
  }, [
    plan,
    stationId,
    businessDate,
    selectedTemplate,
    rows,
    sharedTerminalIds,
    allPlans,
    dayStartsAt,
  ]);

  const conflictLookup = useMemo(
    () => buildConflictLookup(allPlans, dispensers, staff, terminals),
    [allPlans, dispensers, staff, terminals],
  );

  const toggleDu = (duId: string) => {
    if (readOnly) return;
    setAssignmentError(null);
    setRows((prev) => {
      if (prev.some((r) => r.duId === duId)) {
        return prev.filter((r) => r.duId !== duId);
      }
      return [...prev, { duId, userId: '', terminalIds: [] }];
    });
  };

  const updateRowUser = (duId: string, userId: string) => {
    if (readOnly) return;
    setAssignmentError(null);
    setRows((prev) => prev.map((r) => (r.duId === duId ? { ...r, userId } : r)));
  };

  const toggleTerminalOnDu = (duId: string, terminalId: string) => {
    if (readOnly) return;
    setRows((prev) =>
      prev.map((r) => {
        if (r.duId !== duId) return r;
        const has = r.terminalIds.includes(terminalId);
        return {
          ...r,
          terminalIds: has
            ? r.terminalIds.filter((id) => id !== terminalId)
            : [...r.terminalIds, terminalId],
        };
      }),
    );
  };

  const toggleSharedTerminal = (terminalId: string) => {
    if (readOnly) return;
    setSharedTerminalIds((prev) =>
      prev.includes(terminalId) ? prev.filter((id) => id !== terminalId) : [...prev, terminalId],
    );
  };

  const busy = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  const onSubmit = async (meta: FormMetaValues) => {
    if (readOnly) return;
    setApiError(null);
    setAssignmentError(null);

    if (rows.length === 0) {
      setAssignmentError('Select at least one Dispenser for this shift plan.');
      return;
    }
    const unassigned = rows.find((r) => !r.userId);
    if (unassigned) {
      const du = dispensers.find((d) => d.id === unassigned.duId);
      const label = du ? (dispenserLabel({ duCode: du.code, duName: du.name }) ?? du.code) : 'DU';
      setAssignmentError(`Select an Attendant for ${label}.`);
      return;
    }

    const assignments = rows.map((r) => ({ duId: r.duId, userId: r.userId }));
    const terminalLinks = [
      ...rows.flatMap((r) => r.terminalIds.map((terminalId) => ({ terminalId, duId: r.duId }))),
      ...sharedTerminalIds.map((terminalId) => ({ terminalId, duId: null as string | null })),
    ];
    const trimmedNotes = meta.notes.trim() || null;

    try {
      if (plan) {
        const res = await updateMutation.mutateAsync({
          planId: plan.id,
          body: {
            assignments,
            terminalLinks,
            notes: trimmedNotes,
          },
        });
        toast.success(
          res.warnings.length > 0
            ? `Shift plan updated with ${res.warnings.length} overlap warning${res.warnings.length === 1 ? '' : 's'}.`
            : 'Shift plan updated.',
        );
      } else {
        const body = {
          stationId,
          businessDate: meta.businessDate,
          shiftTemplateId: meta.shiftTemplateId,
          assignments,
          terminalLinks,
          notes: trimmedNotes,
        };
        const res = await saveKeyed(body, (idempotencyKey) =>
          createMutation.mutateAsync({ body, idempotencyKey }),
        );
        toast.success(
          res.warnings.length > 0
            ? `Shift plan saved with ${res.warnings.length} overlap warning${res.warnings.length === 1 ? '' : 's'}.`
            : 'Shift plan saved.',
        );
      }
      onClose();
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Could not save the shift plan. Check your entries and try again.';
      setApiError(message);
    }
  };

  const handleToggleSkip = async () => {
    if (!plan || readOnly) return;
    setApiError(null);
    const nextStatus = isSkipped ? 'PLANNED' : 'SKIPPED';
    try {
      await updateMutation.mutateAsync({
        planId: plan.id,
        body: { status: nextStatus },
      });
      toast.success(nextStatus === 'SKIPPED' ? 'Shift plan skipped.' : 'Shift plan restored.');
      onClose();
    } catch (err: unknown) {
      setApiError(
        err instanceof Error && err.message ? err.message : 'Could not update shift plan status.',
      );
    }
  };

  const handleDelete = async () => {
    if (!plan || readOnly) return;
    setApiError(null);
    try {
      await deleteMutation.mutateAsync(plan.id);
      toast.success('Shift plan deleted.');
      onClose();
    } catch (err: unknown) {
      setApiError(
        err instanceof Error && err.message ? err.message : 'Could not delete the shift plan.',
      );
    }
  };

  const claimedByDuMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of rows) {
      for (const tid of r.terminalIds) map.set(tid, r.duId);
    }
    return map;
  }, [rows]);

  const sharedSet = useMemo(() => new Set(sharedTerminalIds), [sharedTerminalIds]);

  const subtitle = selectedTemplate
    ? `${selectedTemplate.startTime}–${selectedTemplate.endTime} · ${formatShortDay(businessDate)}`
    : formatShortDay(businessDate);

  const duOptions = useMemo(() => {
    // Include any dispenser already attached to an existing plan even if inactive,
    // so historical/opened rows never vanish in read-only or edit view.
    const byId = new Map<string, ShiftPlanDispenserOption>();
    for (const du of dispensers) byId.set(du.id, du);
    if (plan) {
      for (const a of plan.assignments) {
        if (!byId.has(a.duId)) {
          byId.set(a.duId, { id: a.duId, code: a.duCode, name: a.duName });
        }
      }
    }
    return [...byId.values()];
  }, [dispensers, plan]);

  const terminalOptions = useMemo(() => {
    const byId = new Map<string, ShiftPlanTerminalOption>();
    for (const t of terminals) byId.set(t.id, t);
    if (plan) {
      for (const t of plan.terminalLinks) {
        if (!byId.has(t.terminalId)) {
          byId.set(t.terminalId, {
            id: t.terminalId,
            label: t.terminalLabel,
            terminalCode: t.terminalCode,
          });
        }
      }
    }
    return [...byId.values()];
  }, [terminals, plan]);

  const staffOptions = useMemo(() => {
    const byId = new Map<string, ShiftPlanStaffOption>();
    for (const u of staff) byId.set(u.id, u);
    if (plan) {
      for (const a of plan.assignments) {
        if (!byId.has(a.userId)) {
          byId.set(a.userId, { id: a.userId, fullName: a.userName });
        }
      }
    }
    return [...byId.values()];
  }, [staff, plan]);

  const formId = 'shift-plan-drawer-form';

  return (
    <Drawer
      isOpen
      onClose={onClose}
      title={plan ? (selectedTemplate?.name ?? 'Shift plan') : 'Plan shift'}
      subtitle={subtitle}
      widthVariant="wide"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {plan && !readOnly && !confirmingDelete && (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleToggleSkip()}
                >
                  {isSkipped ? 'Restore' : 'Skip'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => setConfirmingDelete(true)}
                  className="text-danger-fg"
                >
                  Delete
                </Button>
              </>
            )}
            {plan && !readOnly && confirmingDelete && (
              <div className="flex items-center gap-1.5" role="group" aria-label="Confirm delete">
                <span className="text-[12px] text-ink-muted">Delete this plan?</span>
                <Button
                  type="button"
                  variant="danger"
                  size="xs"
                  loading={deleteMutation.isPending}
                  disabled={busy}
                  onClick={() => void handleDelete()}
                >
                  Confirm delete
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={busy}
                  onClick={() => setConfirmingDelete(false)}
                >
                  Cancel
                </Button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>
              {readOnly ? 'Close' : 'Cancel'}
            </Button>
            {plan && plan.status === 'PLANNED' && canOpen && onOpenFromPlan && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => {
                  onOpenFromPlan(plan);
                  onClose();
                }}
              >
                Open shift
              </Button>
            )}
            {!readOnly && (
              <Button
                type="submit"
                form={formId}
                variant="primary"
                size="sm"
                loading={createMutation.isPending || updateMutation.isPending}
                disabled={busy}
              >
                {plan ? 'Save changes' : 'Save plan'}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <Form
        id={formId}
        onSubmit={handleSubmit(onSubmit)}
        noValidate
        className="flex flex-col gap-4"
      >
        {plan && (
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={planStatusTone(plan.status)} dot size="sm">
              {planStatusLabel(plan.status)}
            </Chip>
            {isOpened && (
              <span className="text-[12px] text-ink-muted">
                Linked to an opened Shift — editing is disabled.
              </span>
            )}
            {!isOpened && !canPlan && (
              <span className="text-[12px] text-ink-muted">
                Read-only view — you do not have permission to edit shift plans.
              </span>
            )}
          </div>
        )}

        {apiError && <Banner severity="danger">{apiError}</Banner>}

        {draftConflicts.length > 0 && (
          <Banner
            severity="warning"
            title={`${draftConflicts.length} overlap warning${draftConflicts.length === 1 ? '' : 's'} (non-blocking)`}
          >
            <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4 text-[12px]">
              {draftConflicts.map((c, idx) => (
                <li key={`${c.conflictingPlanId}-${c.resourceType}-${c.resourceId}-${idx}`}>
                  {describeConflict(c, conflictLookup)}
                </li>
              ))}
            </ul>
          </Banner>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label="Shift template"
            htmlFor="plan-shift-template"
            required
            error={errors.shiftTemplateId?.message}
          >
            <Select
              id="plan-shift-template"
              disabled={readOnly || !!plan}
              invalid={!!errors.shiftTemplateId}
              {...register('shiftTemplateId')}
            >
              {activeTemplates.length === 0 && !plan && (
                <option value="">No active templates</option>
              )}
              {activeTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.startTime}–{t.endTime})
                </option>
              ))}
              {plan && !activeTemplates.some((t) => t.id === plan.shiftTemplateId) && (
                <option value={plan.shiftTemplateId}>
                  {plan.templateName} ({plan.startTime}–{plan.endTime})
                </option>
              )}
            </Select>
          </Field>

          <Field
            label="Business date"
            htmlFor="plan-business-date"
            required
            error={errors.businessDate?.message}
          >
            <DatePickerButton
              id="plan-business-date"
              variant="field"
              aria-label="Business date"
              value={businessDate}
              disabled={readOnly || !!plan}
              invalid={!!errors.businessDate}
              onChange={(date) => setValue('businessDate', date, { shouldValidate: true })}
            />
          </Field>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-muted">
              Dispensers, Attendants &amp; POS Terminals
            </span>
            <span className="font-mono text-[12px] tabular-nums text-ink-muted">
              {rows.length} of {duOptions.length} selected
            </span>
          </div>

          {assignmentError && (
            <p role="alert" className="text-[12px] text-danger-fg">
              {assignmentError}
            </p>
          )}

          {duOptions.length === 0 ? (
            <Panel className="p-3 text-[12px] text-ink-muted">
              No active Dispensers configured at this station.
            </Panel>
          ) : (
            <div className="flex flex-col gap-2">
              {duOptions.map((du) => {
                const label =
                  dispenserLabel({ duCode: du.code, duName: du.name }) ?? du.code ?? du.name ?? '';
                const row = rows.find((r) => r.duId === du.id);
                const active = !!row;
                const duHasConflict = draftConflicts.some(
                  (c) =>
                    (c.resourceType === 'DU' && c.resourceId === du.id) ||
                    (row && c.resourceType === 'ATTENDANT' && c.resourceId === row.userId) ||
                    (row &&
                      c.resourceType === 'TERMINAL' &&
                      row.terminalIds.includes(c.resourceId)),
                );

                return (
                  <Panel
                    key={du.id}
                    className={
                      duHasConflict
                        ? 'border-warning-fg/50 bg-warning-bg/30 p-3'
                        : active
                          ? 'p-3'
                          : 'p-2.5 opacity-75'
                    }
                  >
                    <div className="flex flex-col gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium text-ink-strong">
                          <input
                            type="checkbox"
                            checked={active}
                            disabled={readOnly}
                            onChange={() => toggleDu(du.id)}
                          />
                          <span className="font-mono">{label}</span>
                        </label>
                        <div className="flex items-center gap-1.5">
                          {duHasConflict && (
                            <Icon
                              name="alert-triangle"
                              size="xs"
                              className="text-warning-fg"
                              aria-label={`${label} has an overlap warning`}
                            />
                          )}
                          {active && (
                            <Chip tone="neutral" size="sm">
                              {row.terminalIds.length > 0
                                ? `${row.terminalIds.length} POS`
                                : 'No POS'}
                            </Chip>
                          )}
                        </div>
                      </div>

                      {active && row && (
                        <div className="flex flex-col gap-2.5 pl-5">
                          <Field label="Attendant" htmlFor={`plan-attendant-${du.id}`} required>
                            <Select
                              id={`plan-attendant-${du.id}`}
                              value={row.userId}
                              disabled={readOnly}
                              onChange={(e) => updateRowUser(du.id, e.target.value)}
                            >
                              <option value="">— Select attendant —</option>
                              {staffOptions.map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.fullName}
                                  {u.role ? ` (${u.role})` : ''}
                                </option>
                              ))}
                            </Select>
                          </Field>

                          {terminalOptions.length > 0 && (
                            <Field
                              label="Payment terminals"
                              hint="Select one or more POS terminals for this Dispenser"
                            >
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {terminalOptions.map((t) => {
                                  const selected = row.terminalIds.includes(t.id);
                                  const ownerDuId = claimedByDuMap.get(t.id);
                                  const usedByOtherDu =
                                    ownerDuId !== undefined && ownerDuId !== du.id;
                                  const usedShared = sharedSet.has(t.id);
                                  const disabled = readOnly || usedByOtherDu || usedShared;
                                  const suffix = usedByOtherDu
                                    ? ' (used)'
                                    : usedShared
                                      ? ' (shared)'
                                      : '';
                                  return (
                                    <ToggleChip
                                      key={t.id}
                                      pressed={selected}
                                      disabled={disabled}
                                      onClick={() => toggleTerminalOnDu(du.id, t.id)}
                                    >
                                      {t.label}
                                      {suffix}
                                    </ToggleChip>
                                  );
                                })}
                              </div>
                            </Field>
                          )}
                        </div>
                      )}
                    </div>
                  </Panel>
                );
              })}
            </div>
          )}
        </div>

        {terminalOptions.length > 0 && (
          <Panel className="p-3" role="group" aria-label="Shift-wide shared terminals">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-muted">
                  Shift-wide shared terminals
                </span>
                <Chip tone="neutral" size="sm">
                  {sharedTerminalIds.length} shared
                </Chip>
              </div>
              <p className="text-[12px] text-ink-muted">
                Terminals not tied to a single Dispenser (available across the shift).
              </p>
              <div className="flex flex-wrap gap-1.5">
                {terminalOptions.map((t) => {
                  const selected = sharedSet.has(t.id);
                  const claimedDuId = claimedByDuMap.get(t.id);
                  const claimedByDu = claimedDuId !== undefined;
                  return (
                    <ToggleChip
                      key={t.id}
                      pressed={selected}
                      disabled={readOnly || claimedByDu}
                      onClick={() => toggleSharedTerminal(t.id)}
                    >
                      {t.label}
                      {claimedByDu ? ' (on DU)' : ''}
                    </ToggleChip>
                  );
                })}
              </div>
            </div>
          </Panel>
        )}

        <Field
          label="Notes"
          htmlFor="plan-notes"
          hint="Visible to Managers and Staff on the roster"
          error={errors.notes?.message}
        >
          <Textarea
            id="plan-notes"
            rows={2}
            disabled={readOnly}
            placeholder="e.g. Tanker expected at 08:00, keep DU3 on diesel"
            invalid={!!errors.notes}
            {...register('notes')}
          />
        </Field>
      </Form>
    </Drawer>
  );
};
