import { z } from 'zod';
import {
  shiftPlanEditableStatusSchema,
  type ShiftPlanConflictWarning,
  type ShiftPlanEditableStatus,
} from '@pump/shared';
import {
  BusinessEvents,
  conflictError,
  err,
  eventFromContext,
  invariantViolation,
  notFoundError,
  ok,
  validationError,
  type EventPublisher,
  type ExecutionContext,
  type Result,
  type UseCase,
} from '../../../kernel/index.js';
import { loadPlanConflictWarnings } from './helpers.js';
import type { ShiftPlanRepository, ShiftPlanWithAssignments } from './ports.js';

export interface UpdateShiftPlanStatusCommand {
  planId: string;
  status: ShiftPlanEditableStatus;
}

export interface UpdateShiftPlanStatusDeps {
  shiftPlans: ShiftPlanRepository;
  events: EventPublisher;
}

export interface UpdateShiftPlanStatusResult {
  plan: ShiftPlanWithAssignments;
  warnings: ShiftPlanConflictWarning[];
}

const updateShiftPlanStatusSchema = z.object({
  planId: z.string().uuid('planId must be a valid UUID'),
  status: shiftPlanEditableStatusSchema,
});

/**
 * Transitions a shift plan between `PLANNED` and `SKIPPED`.
 * Rejects `OPENED` plans so linked operational Shifts remain immutable.
 */
export class UpdateShiftPlanStatus implements UseCase<
  UpdateShiftPlanStatusCommand,
  UpdateShiftPlanStatusResult
> {
  constructor(private readonly deps: UpdateShiftPlanStatusDeps) {}

  async execute(
    input: UpdateShiftPlanStatusCommand,
    ctx: ExecutionContext,
  ): Promise<Result<UpdateShiftPlanStatusResult>> {
    const parsed = updateShiftPlanStatusSchema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError(
          parsed.error.issues[0]?.message ?? 'Invalid shift plan status update payload',
          { issues: parsed.error.issues },
        ),
      );
    }
    const { planId, status } = parsed.data;

    const existing = await this.deps.shiftPlans.findById(ctx.organizationId, planId, {
      forUpdate: true,
    });
    if (
      !existing ||
      existing.archivedAt !== null ||
      (ctx.stationId && existing.stationId !== ctx.stationId)
    ) {
      return err(notFoundError('ShiftPlan', planId));
    }

    if (existing.status === 'OPENED') {
      return err(
        invariantViolation('Opened shift plans cannot be skipped or restored', {
          planId: existing.id,
          openedShiftId: existing.openedShiftId,
        }),
      );
    }

    const nowIso = ctx.clock.now().toISOString();
    const updated = await this.deps.shiftPlans.update(ctx.organizationId, existing.id, {
      status,
      updatedBy: ctx.actorId ?? null,
      updatedAt: nowIso,
    });
    if (!updated) {
      return err(
        conflictError('Shift plan status can no longer be updated', {
          planId: existing.id,
        }),
      );
    }

    const warnings = await loadPlanConflictWarnings(
      this.deps.shiftPlans,
      ctx.organizationId,
      updated.stationId,
      updated.businessDate,
      updated.businessDate,
      ctx.businessDayStartsAt,
      new Set([updated.id]),
    );

    const transitionedToSkipped = existing.status !== 'SKIPPED' && updated.status === 'SKIPPED';
    await this.deps.events.publish([
      eventFromContext(ctx, {
        eventType: transitionedToSkipped
          ? BusinessEvents.SHIFT_PLAN_SKIPPED
          : BusinessEvents.SHIFT_PLAN_UPDATED,
        aggregateType: 'shift_plan',
        aggregateId: updated.id,
        stationId: updated.stationId,
        payload: {
          planId: updated.id,
          businessDate: updated.businessDate,
          shiftTemplateId: updated.shiftTemplateId,
          status: updated.status,
          previousStatus: existing.status,
        },
      }),
    ]);

    return ok({ plan: updated, warnings });
  }
}
