import React, { useMemo, useState } from 'react';
import { z } from 'zod';
import {
  createShiftPlanBodySchema,
  detectShiftPlanConflicts,
  dispenserLabel,
  isValidBusinessDate,
  shiftBusinessDate,
  type ShiftPlanConflictCandidate,
} from '@pump/shared';
import { Drawer } from '../Drawer.js';
import { Banner } from '../primitives/Banner.js';
import { useConfirm } from '../primitives/ConfirmDialog.js';
import { Field, Select, Textarea } from '../primitives/Field.js';
import { useToast } from '../primitives/ToastProvider.js';
import { Checkbox } from '../primitives/Toggle.js';
import {
  Button,
  Chip,
  DataSection,
  DatePickerButton,
  Form,
  Icon,
  Panel,
  StatusChip,
  ToggleChip,
  formatTimeRange12h,
} from '../../pump-ds/index.js';
import { useZodForm } from '../../forms/useZodForm.js';
import { useKeyedSave } from '../../office-records/useKeyedSave.js';
import {
  useCreateShiftPlanMutation,
  useDeleteShiftPlanMutation,
  useDispensers,
  usePaymentTerminals,
  useShiftPlans,
  useShiftTemplates,
  useUpdateShiftPlanMutation,
  useUsers,
} from '../../query/hooks.js';
import type { ShiftPlanWithAssignments } from '../../services/cloud.js';
import { formatShortDay } from '../../utils/format.js';
import {
  buildConflictLookup,
  describeConflict,
  filterActiveByFlag,
  filterActiveDispensers,
  planPumpStatus,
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
  allPlans: readonly ShiftPlanWithAssignments[];
  /** Range of `allPlans` loaded by the parent tab; triggers a targeted fetch when `businessDate` leaves it. */
  loadedRange: { from: string; to: string };
  dayStartsAt: string;
  canPlan: boolean;
  canOpen: boolean;
  onOpenFromPlan?: (plan: ShiftPlanWithAssignments) => void;
  /** Switches the drawer straight into editing an already-occupied `(date, template)` slot. */
  onEditPlan?: (plan: ShiftPlanWithAssignments) => void;
}

/**
 * Form schema reusing the shared `createShiftPlanBodySchema` contract so
 * UUID checks and array/length constraints stay identical across UI and API.
 */
const shiftPlanFormSchema = createShiftPlanBodySchema.pick({
  businessDate: true,
  shiftTemplateId: true,
  notes: true,
  assignments: true,
  terminalLinks: true,
});

type ShiftPlanFormValues = z.input<typeof shiftPlanFormSchema>;

function mergeOptionsWithPlan<T extends { id: string }>(
  base: readonly T[],
  extras: readonly T[],
): T[] {
  const byId = new Map<string, T>();
  for (const item of base) byId.set(item.id, item);
  for (const item of extras) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return [...byId.values()];
}

export const ShiftPlanDrawer: React.FC<ShiftPlanDrawerProps> = (props) => {
  if (!props.isOpen) return null;
  const formKey = props.plan
    ? `edit:${props.plan.id}`
    : `new:${props.defaultDate}:${props.defaultTemplateId ?? ''}:${props.defaultDuId ?? ''}`;
  return <ShiftPlanDrawerBody key={formKey} {...props} />;
};

function buildInitialAssignments(
  plan: ShiftPlanWithAssignments | null,
  defaultDuId?: string,
  fallbackFirstDuId?: string,
): Array<{ duId: string; userId: string }> {
  if (plan) {
    return plan.assignments.map((a) => ({
      duId: a.duId,
      userId: a.userId,
    }));
  }
  if (defaultDuId) return [{ duId: defaultDuId, userId: '' }];
  if (fallbackFirstDuId) return [{ duId: fallbackFirstDuId, userId: '' }];
  return [];
}

function buildInitialTerminalLinks(
  plan: ShiftPlanWithAssignments | null,
): Array<{ terminalId: string; duId: string | null }> {
  if (!plan) return [];
  return plan.terminalLinks.map((t) => ({ terminalId: t.terminalId, duId: t.duId }));
}

const ShiftPlanDrawerBody: React.FC<ShiftPlanDrawerProps> = ({
  onClose,
  stationId,
  plan,
  defaultDate,
  defaultTemplateId,
  defaultDuId,
  allPlans,
  loadedRange,
  dayStartsAt,
  canPlan,
  canOpen,
  onOpenFromPlan,
  onEditPlan,
}) => {
  const toast = useToast();
  const confirm = useConfirm();
  const createMutation = useCreateShiftPlanMutation();
  const updateMutation = useUpdateShiftPlanMutation();
  const deleteMutation = useDeleteShiftPlanMutation();
  const saveKeyed = useKeyedSave(`shift-plan:create:${stationId}:${defaultDate}`);

  const dispensersQ = useDispensers(stationId);
  const templatesQ = useShiftTemplates();
  const terminalsQ = usePaymentTerminals(stationId);
  const usersQ = useUsers();

  const dispensers = useMemo(
    () => filterActiveDispensers(dispensersQ.data as ShiftPlanDispenserOption[] | undefined),
    [dispensersQ.data],
  );
  const templates = useMemo(
    () => (templatesQ.data ?? []) as ShiftPlanTemplateOption[],
    [templatesQ.data],
  );
  const terminals = useMemo(
    () => filterActiveByFlag(terminalsQ.data as ShiftPlanTerminalOption[] | undefined),
    [terminalsQ.data],
  );
  const staff = useMemo(
    () => filterActiveByFlag(usersQ.data as ShiftPlanStaffOption[] | undefined),
    [usersQ.data],
  );

  const activeTemplates = useMemo(() => templates.filter((t) => t.isActive !== false), [templates]);
  const fallbackTemplateId =
    plan?.shiftTemplateId ?? defaultTemplateId ?? activeTemplates[0]?.id ?? '';

  const isOpened = plan?.status === 'OPENED';
  const isSkipped = plan?.status === 'SKIPPED';
  const readOnly = !canPlan || isOpened;

  const fallbackFirstDuId = dispensers[0]?.id;
  const initialAssignments = useMemo(
    () => buildInitialAssignments(plan, defaultDuId, fallbackFirstDuId),
    [plan, defaultDuId, fallbackFirstDuId],
  );
  const initialTerminalLinks = useMemo(() => buildInitialTerminalLinks(plan), [plan]);

  const {
    register,
    watch,
    setValue,
    handleSubmit,
    formState: { errors },
  } = useZodForm<ShiftPlanFormValues>(shiftPlanFormSchema, {
    defaultValues: {
      shiftTemplateId: fallbackTemplateId,
      businessDate: plan?.businessDate ?? defaultDate,
      notes: plan?.notes ?? '',
      assignments: initialAssignments,
      terminalLinks: initialTerminalLinks,
    },
    values: {
      shiftTemplateId: fallbackTemplateId,
      businessDate: plan?.businessDate ?? defaultDate,
      notes: plan?.notes ?? '',
      assignments: initialAssignments,
      terminalLinks: initialTerminalLinks,
    },
    resetOptions: { keepDirtyValues: true },
  });

  const watchedTemplateId = watch('shiftTemplateId');
  const shiftTemplateId = watchedTemplateId || fallbackTemplateId;
  const businessDate = watch('businessDate');
  const formAssignments = watch('assignments');
  const formTerminalLinks = watch('terminalLinks');

  const rows = useMemo(
    () =>
      (formAssignments ?? []).map((a) => ({
        duId: a.duId,
        userId: a.userId,
        terminalIds: (formTerminalLinks ?? [])
          .filter((t) => t.duId === a.duId)
          .map((t) => t.terminalId),
      })),
    [formAssignments, formTerminalLinks],
  );
  const sharedTerminalIds = useMemo(
    () => (formTerminalLinks ?? []).filter((t) => t.duId === null).map((t) => t.terminalId),
    [formTerminalLinks],
  );

  // When the user edits Business date outside the parent's loaded range, fetch
  // the ±1 day window so live conflict detection stays accurate.
  const isDateOutsideRange =
    !plan &&
    isValidBusinessDate(businessDate) &&
    (businessDate < loadedRange.from || businessDate > loadedRange.to);
  const extraPlansQ = useShiftPlans(
    stationId,
    isValidBusinessDate(businessDate) ? shiftBusinessDate(businessDate, -1) : '',
    isValidBusinessDate(businessDate) ? shiftBusinessDate(businessDate, 1) : '',
    { enabled: isDateOutsideRange },
  );

  const referencePlans = useMemo(() => {
    const byId = new Map<string, ShiftPlanWithAssignments>();
    for (const p of allPlans) byId.set(p.id, p);
    for (const p of extraPlansQ.data?.plans ?? []) byId.set(p.id, p);
    return [...byId.values()];
  }, [allPlans, extraPlansQ.data]);

  const [apiError, setApiError] = useState<string | null>(null);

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

  const existingSlotPlan = useMemo(() => {
    if (plan || !shiftTemplateId || !isValidBusinessDate(businessDate)) return null;
    return (
      referencePlans.find(
        (p) =>
          p.archivedAt === null &&
          p.businessDate === businessDate &&
          p.shiftTemplateId === shiftTemplateId,
      ) ?? null
    );
  }, [plan, shiftTemplateId, businessDate, referencePlans]);

  const draftConflicts = useMemo(() => {
    if (!selectedTemplate || !isValidBusinessDate(businessDate) || existingSlotPlan) return [];
    const draftId = plan?.id ?? '__draft__';
    const draftCandidate: ShiftPlanConflictCandidate = {
      id: draftId,
      stationId,
      businessDate,
      status: plan?.status === 'SKIPPED' ? 'SKIPPED' : 'PLANNED',
      templateName: selectedTemplate.name,
      startTime: selectedTemplate.startTime,
      endTime: selectedTemplate.endTime,
      assignments: rows
        .filter((r) => r.userId !== '')
        .map((r) => ({ duId: r.duId, userId: r.userId })),
      terminalLinks: [
        ...rows.flatMap((r) => r.terminalIds.map((terminalId) => ({ terminalId, duId: r.duId }))),
        ...sharedTerminalIds.map((terminalId) => ({ terminalId, duId: null })),
      ],
    };
    const others: ShiftPlanConflictCandidate[] = referencePlans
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
    referencePlans,
    dayStartsAt,
    existingSlotPlan,
  ]);

  const conflictLookup = useMemo(
    () => buildConflictLookup(referencePlans, dispensers, staff, terminals),
    [referencePlans, dispensers, staff, terminals],
  );

  const toggleDu = (duId: string) => {
    if (readOnly) return;
    const current = formAssignments ?? [];
    const exists = current.some((a) => a.duId === duId);
    const nextAssignments = exists
      ? current.filter((a) => a.duId !== duId)
      : [...current, { duId, userId: '' }];
    setValue('assignments', nextAssignments, { shouldValidate: true, shouldDirty: true });
    if (exists) {
      const nextLinks = (formTerminalLinks ?? []).filter((t) => t.duId !== duId);
      setValue('terminalLinks', nextLinks, { shouldValidate: true, shouldDirty: true });
    }
  };

  const updateRowUser = (duId: string, userId: string) => {
    if (readOnly) return;
    const nextAssignments = (formAssignments ?? []).map((a) =>
      a.duId === duId ? { ...a, userId } : a,
    );
    setValue('assignments', nextAssignments, { shouldValidate: true, shouldDirty: true });
  };

  const toggleTerminalOnDu = (duId: string, terminalId: string) => {
    if (readOnly) return;
    const current = formTerminalLinks ?? [];
    const has = current.some((t) => t.duId === duId && t.terminalId === terminalId);
    const nextLinks = has
      ? current.filter((t) => !(t.duId === duId && t.terminalId === terminalId))
      : [...current, { terminalId, duId }];
    setValue('terminalLinks', nextLinks, { shouldValidate: true, shouldDirty: true });
  };

  const toggleSharedTerminal = (terminalId: string) => {
    if (readOnly) return;
    const current = formTerminalLinks ?? [];
    const has = current.some((t) => t.duId === null && t.terminalId === terminalId);
    const nextLinks = has
      ? current.filter((t) => !(t.duId === null && t.terminalId === terminalId))
      : [...current, { terminalId, duId: null }];
    setValue('terminalLinks', nextLinks, { shouldValidate: true, shouldDirty: true });
  };

  const assignmentError = useMemo(() => {
    const aErr = errors.assignments;
    if (!aErr) return null;
    if (typeof aErr.message === 'string') return aErr.message;
    if (Array.isArray(aErr)) {
      for (let i = 0; i < aErr.length; i++) {
        if (aErr[i]?.userId?.message) {
          const duId = formAssignments?.[i]?.duId;
          const du = dispensers.find((d) => d.id === duId);
          const label = du
            ? (dispenserLabel({ duCode: du.code, duName: du.name }) ?? du.code)
            : 'DU';
          return `Select an Attendant for ${label}.`;
        }
      }
    }
    return null;
  }, [errors.assignments, formAssignments, dispensers]);

  const refsFailedOrPending =
    templatesQ.isError ||
    dispensersQ.isError ||
    terminalsQ.isError ||
    usersQ.isError ||
    templatesQ.isPending ||
    dispensersQ.isPending ||
    terminalsQ.isPending ||
    usersQ.isPending;

  const busy = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  const onSubmit = async (values: ShiftPlanFormValues) => {
    if (readOnly || refsFailedOrPending || existingSlotPlan) return;
    setApiError(null);

    const assignments = values.assignments.map((r) => ({ duId: r.duId, userId: r.userId }));
    const terminalLinks = (values.terminalLinks ?? []).map((t) => ({
      terminalId: t.terminalId,
      duId: t.duId,
    }));
    const trimmedNotes = (values.notes ?? '').trim() || null;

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
          businessDate: values.businessDate,
          shiftTemplateId: values.shiftTemplateId,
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
      setApiError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not save the shift plan. Check your entries and try again.',
      );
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
    const confirmed = await confirm({
      title: 'Delete shift plan?',
      message: `Remove ${selectedTemplate?.name ?? plan.templateName} on ${formatShortDay(businessDate)} from the roster. This frees the slot while keeping history.`,
      confirmLabel: 'Delete plan',
      danger: true,
    });
    if (!confirmed) return;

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
    ? `${formatTimeRange12h(selectedTemplate.startTime, selectedTemplate.endTime)} · ${formatShortDay(businessDate)}`
    : formatShortDay(businessDate);

  const duOptions = useMemo(
    () =>
      mergeOptionsWithPlan<ShiftPlanDispenserOption>(
        dispensers,
        plan ? plan.assignments.map((a) => ({ id: a.duId, code: a.duCode, name: a.duName })) : [],
      ),
    [dispensers, plan],
  );
  const terminalOptions = useMemo(
    () =>
      mergeOptionsWithPlan<ShiftPlanTerminalOption>(
        terminals,
        plan
          ? plan.terminalLinks.map((t) => ({
              id: t.terminalId,
              label: t.terminalLabel,
              terminalCode: t.terminalCode,
            }))
          : [],
      ),
    [terminals, plan],
  );
  const staffOptions = useMemo(
    () =>
      mergeOptionsWithPlan<ShiftPlanStaffOption>(
        staff,
        plan ? plan.assignments.map((a) => ({ id: a.userId, fullName: a.userName })) : [],
      ),
    [staff, plan],
  );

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
            {plan && !readOnly && (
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
                  loading={deleteMutation.isPending}
                  disabled={busy}
                  onClick={() => void handleDelete()}
                  className="text-danger-fg"
                >
                  Delete
                </Button>
              </>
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
                disabled={busy || refsFailedOrPending || !!existingSlotPlan}
              >
                {plan ? 'Save changes' : 'Save plan'}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <DataSection
        title="shift plan options"
        query={[templatesQ, dispensersQ, terminalsQ, usersQ]}
        shape="bare"
        placeholderHeight={260}
        enabled
      >
        <Form
          id={formId}
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="flex flex-col gap-4"
        >
          {plan && (
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip status={planPumpStatus(plan.status)} size="sm" />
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

          {isDateOutsideRange && extraPlansQ.isError && (
            <Banner
              severity="warning"
              actionLabel="Retry"
              onAction={() => void extraPlansQ.refetch()}
            >
              Overlap and duplicate-slot checks are temporarily unavailable for{' '}
              {formatShortDay(businessDate)} (the server still enforces slot uniqueness on save).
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
                    {t.name} ({formatTimeRange12h(t.startTime, t.endTime)})
                  </option>
                ))}
                {plan && !activeTemplates.some((t) => t.id === plan.shiftTemplateId) && (
                  <option value={plan.shiftTemplateId}>
                    {plan.templateName} ({formatTimeRange12h(plan.startTime, plan.endTime)})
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

          {existingSlotPlan && (
            <Banner
              severity="danger"
              actionLabel={
                onEditPlan
                  ? existingSlotPlan.status === 'OPENED'
                    ? 'View existing plan'
                    : 'Edit existing plan'
                  : undefined
              }
              onAction={onEditPlan ? () => onEditPlan(existingSlotPlan) : undefined}
            >
              {existingSlotPlan.status === 'OPENED' ? (
                <>
                  An opened shift plan already exists for{' '}
                  <strong>{selectedTemplate?.name ?? existingSlotPlan.templateName}</strong> on{' '}
                  <strong>{formatShortDay(businessDate)}</strong>. Pick another template or date, or
                  view the existing plan.
                </>
              ) : existingSlotPlan.status === 'SKIPPED' ? (
                <>
                  A skipped shift plan already exists for{' '}
                  <strong>{selectedTemplate?.name ?? existingSlotPlan.templateName}</strong> on{' '}
                  <strong>{formatShortDay(businessDate)}</strong>. Pick another template or date, or
                  edit the existing plan to restore or delete it.
                </>
              ) : (
                <>
                  A shift plan already exists for{' '}
                  <strong>{selectedTemplate?.name ?? existingSlotPlan.templateName}</strong> on{' '}
                  <strong>{formatShortDay(businessDate)}</strong>. Pick another template or date, or
                  edit the existing plan.
                </>
              )}
            </Banner>
          )}

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-muted">
                Dispensers, Attendants &amp; POS Terminals
              </span>
              <span className="font-mono text-[12px] tabular-nums text-ink-muted">
                {rows.length} of {duOptions.length} selected
              </span>
            </div>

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

            {assignmentError && (
              <p role="alert" className="text-[12px] text-danger-fg">
                {assignmentError}
              </p>
            )}

            {duOptions.length === 0 ? (
              <Panel flush className="p-3 text-[12px] text-ink-muted">
                No active Dispensers configured at this station.
              </Panel>
            ) : (
              <div className="flex flex-col gap-2">
                {duOptions.map((du) => {
                  const label =
                    dispenserLabel({ duCode: du.code, duName: du.name }) ??
                    du.code ??
                    du.name ??
                    '';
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
                      flush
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
                          <Checkbox
                            id={`plan-du-${du.id}`}
                            checked={active}
                            disabled={readOnly}
                            label={<span className="font-mono">{label}</span>}
                            onChange={() => toggleDu(du.id)}
                          />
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
            <Panel flush className="p-3" role="group" aria-label="Shift-wide shared terminals">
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
      </DataSection>
    </Drawer>
  );
};
