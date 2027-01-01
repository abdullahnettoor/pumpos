import { z } from 'zod';
import {
  updateShiftPlanBodySchema,
  type ShiftPlanConflictWarning,
  type UpdateShiftPlanBody,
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
import type { InServiceDispenserReader, StaffDirectory } from '../shifts/open-shift.js';
import { loadPlanConflictWarnings, validateShiftPlanResources } from './helpers.js';
import type {
  ShiftPlanRepository,
  ShiftPlanResourceReader,
  ShiftPlanWithAssignments,
} from './ports.js';

export type UpdateShiftPlanCommand = UpdateShiftPlanBody & {
  planId: string;
};

export interface UpdateShiftPlanDeps {
  shiftPlans: ShiftPlanRepository;
  dispensers: InServiceDispenserReader;
  staff: StaffDirectory;
  resources: ShiftPlanResourceReader;
  events: EventPublisher;
}

export interface UpdateShiftPlanResult {
  plan: ShiftPlanWithAssignments;
  warnings: ShiftPlanConflictWarning[];
}

const planIdSchema = z.string().uuid('planId must be a valid UUID');

export class UpdateShiftPlan implements UseCase<UpdateShiftPlanCommand, UpdateShiftPlanResult> {
  constructor(private readonly deps: UpdateShiftPlanDeps) {}

  async execute(
    input: UpdateShiftPlanCommand,
    ctx: ExecutionContext,
  ): Promise<Result<UpdateShiftPlanResult>> {
    const { planId, ...body } = input;
    const parsedId = planIdSchema.safeParse(planId);
    if (!parsedId.success) {
      return err(
        validationError(parsedId.error.issues[0]?.message ?? 'planId must be a valid UUID', {
          issues: parsedId.error.issues,
        }),
      );
    }
    const parsed = updateShiftPlanBodySchema.safeParse(body);
    if (!parsed.success) {
      return err(
        validationError(parsed.error.issues[0]?.message ?? 'Invalid shift plan update payload', {
          issues: parsed.error.issues,
        }),
      );
    }
    const cmd = parsed.data;

    const existing = await this.deps.shiftPlans.findById(ctx.organizationId, parsedId.data, {
      forUpdate: true,
    });
    if (
      !existing ||
      existing.archivedAt !== null ||
      (ctx.stationId && existing.stationId !== ctx.stationId)
    ) {
      return err(notFoundError('ShiftPlan', parsedId.data));
    }

    if (existing.status === 'OPENED') {
      return err(
        invariantViolation('Opened shift plans cannot be edited', {
          planId: existing.id,
          openedShiftId: existing.openedShiftId,
        }),
      );
    }

    const nextAssignments =
      cmd.assignments ??
      existing.assignments.map((a) => ({
        duId: a.duId,
        userId: a.userId,
      }));
    const nextTerminalLinks =
      cmd.terminalLinks ??
      existing.terminalLinks.map((t) => ({
        terminalId: t.terminalId,
        duId: t.duId,
      }));

    if (cmd.assignments !== undefined || cmd.terminalLinks !== undefined) {
      const resourceError = await validateShiftPlanResources(
        ctx.organizationId,
        existing.stationId,
        nextAssignments,
        nextTerminalLinks,
        {
          dispensers: this.deps.dispensers,
          staff: this.deps.staff,
          resources: this.deps.resources,
        },
      );
      if (resourceError) return err(resourceError);
    }

    const nowIso = ctx.clock.now().toISOString();
    const updated = await this.deps.shiftPlans.update(
      ctx.organizationId,
      existing.id,
      {
        ...(cmd.status !== undefined ? { status: cmd.status } : {}),
        ...(cmd.notes !== undefined ? { notes: cmd.notes } : {}),
        updatedBy: ctx.actorId ?? null,
        updatedAt: nowIso,
      },
      cmd.assignments !== undefined || cmd.terminalLinks !== undefined
        ? {
            ...(cmd.assignments !== undefined ? { assignments: cmd.assignments } : {}),
            ...(cmd.terminalLinks !== undefined ? { terminalLinks: cmd.terminalLinks } : {}),
          }
        : undefined,
    );
    if (!updated) {
      return err(
        conflictError('Shift plan can no longer be edited', {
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
