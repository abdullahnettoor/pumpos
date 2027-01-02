import {
  copyShiftPlansBodySchema,
  shiftBusinessDate,
  type CopyShiftPlansBody,
  type ShiftPlanConflictWarning,
} from '@pump/shared';
import {
  BusinessEvents,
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
import { loadPlanConflictWarnings, requireActorUuid, uniqueIds } from './helpers.js';
import type {
  ShiftPlanRepository,
  ShiftPlanResourceReader,
  ShiftPlanWithAssignments,
} from './ports.js';

export interface CopyShiftPlansDeps {
  references: TenantReferenceReader;
  shiftPlans: ShiftPlanRepository;
  dispensers: InServiceDispenserReader;
  staff: StaffDirectory;
  resources: ShiftPlanResourceReader;
  events: EventPublisher;
}

export interface CopyShiftPlanNotice {
  sourcePlanId: string;
  targetDate: string;
  templateName: string;
  reason: 'SLOT_EXISTS' | 'TEMPLATE_INACTIVE' | 'NO_ACTIVE_ASSIGNMENTS';
}

export interface CopyShiftPlansResult {
  copiedCount: number;
  skippedCount: number;
  createdPlans: ShiftPlanWithAssignments[];
  warnings: ShiftPlanConflictWarning[];
  notices: CopyShiftPlanNotice[];
}

export class CopyShiftPlans implements UseCase<CopyShiftPlansBody, CopyShiftPlansResult> {
  constructor(private readonly deps: CopyShiftPlansDeps) {}

  async execute(
    input: CopyShiftPlansBody,
    ctx: ExecutionContext,
  ): Promise<Result<CopyShiftPlansResult>> {
    const parsed = copyShiftPlansBodySchema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError(parsed.error.issues[0]?.message ?? 'Invalid copy shift plans command', {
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

    const actor = requireActorUuid(ctx.actorId, 'copy shift plans');
    if (!actor.ok) return err(actor.error);

    const dayCount = cmd.mode === 'week' ? 7 : 1;
    const sourceEndDate = shiftBusinessDate(cmd.sourceStartDate, dayCount - 1);
    const targetEndDate = shiftBusinessDate(cmd.targetStartDate, dayCount - 1);

    const targetBySourceDate = new Map<string, string>();
    for (let i = 0; i < dayCount; i++) {
      targetBySourceDate.set(
        shiftBusinessDate(cmd.sourceStartDate, i),
        shiftBusinessDate(cmd.targetStartDate, i),
      );
    }

    const [sourceAll, existingTargets] = await Promise.all([
      this.deps.shiftPlans.listByStationDateRange(
        ctx.organizationId,
        cmd.stationId,
        cmd.sourceStartDate,
        sourceEndDate,
      ),
      this.deps.shiftPlans.listByStationDateRange(
        ctx.organizationId,
        cmd.stationId,
        cmd.targetStartDate,
        targetEndDate,
      ),
    ]);

    // Ignore archived (already excluded by repo) and SKIPPED source plans.
    const sourcePlans = sourceAll.filter((p) => p.archivedAt === null && p.status !== 'SKIPPED');

    const occupiedSlots = new Set(
      existingTargets
        .filter((p) => p.archivedAt === null)
        .map((p) => `${p.businessDate}|${p.shiftTemplateId}`),
    );

    const templateIds = uniqueIds(sourcePlans.map((p) => p.shiftTemplateId));
    const userIds = uniqueIds(sourcePlans.flatMap((p) => p.assignments.map((a) => a.userId)));
    const terminalIds = uniqueIds(
      sourcePlans.flatMap((p) => p.terminalLinks.map((t) => t.terminalId)),
    );

    const [activeTemplates, inServiceDuIds, assignableUserIds, activeTerminalIds] =
      await Promise.all([
        this.deps.resources.findActiveTemplates(ctx.organizationId, templateIds),
        this.deps.dispensers.listInServiceIds(ctx.organizationId, cmd.stationId),
        this.deps.staff.findAssignableUserIds(ctx.organizationId, cmd.stationId, userIds),
        this.deps.resources.findActiveTerminalIds(ctx.organizationId, cmd.stationId, terminalIds),
      ]);
    const activeDuSet = new Set(inServiceDuIds);

    const createdPlans: ShiftPlanWithAssignments[] = [];
    const notices: CopyShiftPlanNotice[] = [];
    let skippedCount = 0;
    const nowIso = ctx.clock.now().toISOString();

    for (const source of sourcePlans) {
      const targetDate = targetBySourceDate.get(source.businessDate);
      if (!targetDate) continue;

      const slotKey = `${targetDate}|${source.shiftTemplateId}`;
      if (occupiedSlots.has(slotKey)) {
        skippedCount++;
        notices.push({
          sourcePlanId: source.id,
          targetDate,
          templateName: source.templateName,
          reason: 'SLOT_EXISTS',
        });
        continue;
      }

      if (!activeTemplates.has(source.shiftTemplateId)) {
        skippedCount++;
        notices.push({
          sourcePlanId: source.id,
          targetDate,
          templateName: source.templateName,
          reason: 'TEMPLATE_INACTIVE',
        });
        continue;
      }

      const validAssignments = source.assignments
        .filter((a) => activeDuSet.has(a.duId) && assignableUserIds.has(a.userId))
        .map((a) => ({ duId: a.duId, userId: a.userId }));

      if (validAssignments.length === 0) {
        skippedCount++;
        notices.push({
          sourcePlanId: source.id,
          targetDate,
          templateName: source.templateName,
          reason: 'NO_ACTIVE_ASSIGNMENTS',
        });
        continue;
      }

      const assignedDuIds = new Set(validAssignments.map((a) => a.duId));
      const validTerminalLinks = source.terminalLinks
        .filter(
          (t) =>
            activeTerminalIds.has(t.terminalId) && (t.duId === null || assignedDuIds.has(t.duId)),
        )
        .map((t) => ({ terminalId: t.terminalId, duId: t.duId }));

      const created = await this.deps.shiftPlans.create({
        id: ctx.ids.newId(),
        organizationId: ctx.organizationId,
        stationId: cmd.stationId,
        businessDate: targetDate,
        shiftTemplateId: source.shiftTemplateId,
        status: 'PLANNED',
        notes: source.notes,
        createdBy: actor.actorId,
        nowIso,
        assignments: validAssignments,
        terminalLinks: validTerminalLinks,
      });

      if (!created) {
        skippedCount++;
        notices.push({
          sourcePlanId: source.id,
          targetDate,
          templateName: source.templateName,
          reason: 'SLOT_EXISTS',
        });
        occupiedSlots.add(slotKey);
        continue;
      }

      createdPlans.push(created);
      occupiedSlots.add(slotKey);
    }

    const createdIds = new Set(createdPlans.map((p) => p.id));
    const warnings = await loadPlanConflictWarnings(
      this.deps.shiftPlans,
      ctx.organizationId,
      cmd.stationId,
      cmd.targetStartDate,
      targetEndDate,
      ctx.businessDayStartsAt,
      createdIds,
    );

    if (createdPlans.length > 0) {
      await this.deps.events.publish([
        eventFromContext(ctx, {
          eventType: BusinessEvents.SHIFT_PLANS_COPIED,
          aggregateType: 'shift_plan',
          aggregateId: createdPlans[0].id,
          stationId: cmd.stationId,
          payload: {
            mode: cmd.mode,
            sourceStartDate: cmd.sourceStartDate,
            targetStartDate: cmd.targetStartDate,
            copiedCount: createdPlans.length,
            skippedCount,
            createdPlanIds: createdPlans.map((p) => p.id),
          },
        }),
      ]);
    }

    return ok({
      copiedCount: createdPlans.length,
      skippedCount,
      createdPlans,
      warnings,
      notices,
    });
  }
}
