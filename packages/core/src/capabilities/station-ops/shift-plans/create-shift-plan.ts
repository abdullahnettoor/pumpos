import {
  createShiftPlanBodySchema,
  type CreateShiftPlanBody,
  type ShiftPlanConflictWarning,
} from '@pump/shared';
import {
  BusinessEvents,
  conflictError,
  err,
  eventFromContext,
  ok,
  requireTenantReference,
  validationError,
  type EventPublisher,
  type ExecutionContext,
  type Result,
  type TenantReferenceReader,
  type UseCase,
} from '../../../kernel/index.js';
import type { InServiceDispenserReader, StaffDirectory } from '../shifts/open-shift.js';
import {
  loadPlanConflictWarnings,
  requireActorUuid,
  validateShiftPlanResources,
} from './helpers.js';
import type {
  ShiftPlanRepository,
  ShiftPlanResourceReader,
  ShiftPlanWithAssignments,
} from './ports.js';

export interface CreateShiftPlanDeps {
  references: TenantReferenceReader;
  shiftPlans: ShiftPlanRepository;
  dispensers: InServiceDispenserReader;
  staff: StaffDirectory;
  resources: ShiftPlanResourceReader;
  events: EventPublisher;
}

export interface CreateShiftPlanResult {
  plan: ShiftPlanWithAssignments;
  warnings: ShiftPlanConflictWarning[];
}

export class CreateShiftPlan implements UseCase<CreateShiftPlanBody, CreateShiftPlanResult> {
  constructor(private readonly deps: CreateShiftPlanDeps) {}

  async execute(
    input: CreateShiftPlanBody,
    ctx: ExecutionContext,
  ): Promise<Result<CreateShiftPlanResult>> {
    const parsed = createShiftPlanBodySchema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError(parsed.error.issues[0]?.message ?? 'Invalid shift plan payload', {
          issues: parsed.error.issues,
        }),
      );
    }
    const cmd = parsed.data;

    const stationCheck = await requireTenantReference(
      this.deps.references,
      ctx.organizationId,
      'Station',
      cmd.stationId,
    );
    if (!stationCheck.success) return stationCheck;

    const templates = await this.deps.resources.findActiveTemplates(ctx.organizationId, [
      cmd.shiftTemplateId,
    ]);
    const template = templates.get(cmd.shiftTemplateId);
    if (!template) {
      return err(
        validationError('Shift template must be active and belong to this organization', {
          shiftTemplateId: cmd.shiftTemplateId,
        }),
      );
    }

    const resourceError = await validateShiftPlanResources(
      ctx.organizationId,
      cmd.stationId,
      cmd.assignments,
      cmd.terminalLinks,
      {
        dispensers: this.deps.dispensers,
        staff: this.deps.staff,
        resources: this.deps.resources,
      },
    );
    if (resourceError) return err(resourceError);

    const actor = requireActorUuid(ctx.actorId, 'create a shift plan');
    if (!actor.ok) return err(actor.error);

    const existing = await this.deps.shiftPlans.findActiveBySlot(
      ctx.organizationId,
      cmd.stationId,
      cmd.businessDate,
      cmd.shiftTemplateId,
    );
    if (existing) {
      return err(
        conflictError('A shift plan already exists for this date and shift template', {
          existingPlanId: existing.id,
          businessDate: cmd.businessDate,
          shiftTemplateId: cmd.shiftTemplateId,
        }),
      );
    }

    const nowIso = ctx.clock.now().toISOString();
    const planId = ctx.ids.newId();
    const plan = await this.deps.shiftPlans.create({
      id: planId,
      organizationId: ctx.organizationId,
      stationId: cmd.stationId,
      businessDate: cmd.businessDate,
      shiftTemplateId: cmd.shiftTemplateId,
      status: 'PLANNED',
      notes: cmd.notes ?? null,
      createdBy: actor.actorId,
      nowIso,
      assignments: cmd.assignments,
      terminalLinks: cmd.terminalLinks,
    });
    if (!plan) {
      return err(
        conflictError('A shift plan already exists for this date and shift template', {
          businessDate: cmd.businessDate,
          shiftTemplateId: cmd.shiftTemplateId,
        }),
      );
    }

    const warnings = await loadPlanConflictWarnings(
      this.deps.shiftPlans,
      ctx.organizationId,
      cmd.stationId,
      plan.businessDate,
      plan.businessDate,
      ctx.businessDayStartsAt,
      new Set([plan.id]),
    );

    await this.deps.events.publish([
      eventFromContext(ctx, {
        eventType: BusinessEvents.SHIFT_PLAN_CREATED,
        aggregateType: 'shift_plan',
        aggregateId: plan.id,
        stationId: plan.stationId,
        payload: {
          planId: plan.id,
          businessDate: plan.businessDate,
          shiftTemplateId: plan.shiftTemplateId,
          assignmentCount: plan.assignments.length,
          terminalLinkCount: plan.terminalLinks.length,
        },
      }),
    ]);

    return ok({ plan, warnings });
  }
}
