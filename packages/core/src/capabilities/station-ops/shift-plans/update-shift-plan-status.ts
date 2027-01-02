import { z } from 'zod';
import {
  shiftPlanEditableStatusSchema,
  type ShiftPlanConflictWarning,
  type ShiftPlanEditableStatus,
} from '@pump/shared';
import {
  conflictError,
  err,
  ok,
  validationError,
  type EventPublisher,
  type ExecutionContext,
  type Result,
  type UseCase,
} from '../../../kernel/index.js';
import {
  loadEditableShiftPlan,
  loadPlanConflictWarnings,
  publishShiftPlanUpdateEvent,
} from './helpers.js';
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

    const loaded = await loadEditableShiftPlan(
      this.deps.shiftPlans,
      ctx,
      planId,
      'Opened shift plans cannot be skipped or restored',
    );
    if (!loaded.ok) return err(loaded.error);
    const existing = loaded.plan;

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

    await publishShiftPlanUpdateEvent(this.deps.events, ctx, updated, existing.status);

    return ok({ plan: updated, warnings });
  }
}
