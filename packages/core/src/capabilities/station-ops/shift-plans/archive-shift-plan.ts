import { z } from 'zod';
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
import type { ShiftPlanRepository } from './ports.js';

export interface ArchiveShiftPlanCommand {
  planId: string;
}

const schema = z.object({
  planId: z.string().uuid('planId must be a valid UUID'),
});

export interface ArchiveShiftPlanDeps {
  shiftPlans: ShiftPlanRepository;
  events: EventPublisher;
}

export interface ArchiveShiftPlanResult {
  planId: string;
  archivedAt: string;
}

export class ArchiveShiftPlan implements UseCase<ArchiveShiftPlanCommand, ArchiveShiftPlanResult> {
  constructor(private readonly deps: ArchiveShiftPlanDeps) {}

  async execute(
    input: ArchiveShiftPlanCommand,
    ctx: ExecutionContext,
  ): Promise<Result<ArchiveShiftPlanResult>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError(parsed.error.issues[0]?.message ?? 'Invalid archive shift plan command', {
          issues: parsed.error.issues,
        }),
      );
    }
    const { planId } = parsed.data;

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
        invariantViolation('Opened shift plans cannot be archived', {
          planId: existing.id,
          openedShiftId: existing.openedShiftId,
        }),
      );
    }

    const archivedAt = ctx.clock.now().toISOString();
    const archived = await this.deps.shiftPlans.archive(
      ctx.organizationId,
      existing.id,
      ctx.actorId ?? null,
      archivedAt,
    );
    if (!archived) {
      return err(
        conflictError('Shift plan can no longer be archived', {
          planId: existing.id,
        }),
      );
    }

    await this.deps.events.publish([
      eventFromContext(ctx, {
        eventType: BusinessEvents.SHIFT_PLAN_ARCHIVED,
        aggregateType: 'shift_plan',
        aggregateId: existing.id,
        stationId: existing.stationId,
        payload: {
          planId: existing.id,
          businessDate: existing.businessDate,
          shiftTemplateId: existing.shiftTemplateId,
        },
      }),
    ]);

    return ok({ planId: existing.id, archivedAt });
  }
}
