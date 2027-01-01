import { and, asc, eq, gte, inArray, isNull, lte, ne, sql, type SQL } from 'drizzle-orm';
import { schema, type DbExecutor } from '@pump/db';
import type {
  CreateShiftPlanRecordInput,
  ReopenedShiftPlan,
  ShiftPlanAssignment,
  ShiftPlanRepository,
  ShiftPlanResourceReader,
  ShiftPlanTerminalLink,
  ShiftPlanWithAssignments,
  UpdateShiftPlanChildren,
  UpdateShiftPlanPatch,
  UserUpcomingPlan,
} from '@pump/core';
import { byNaturalField, dispenserLabel, type ShiftPlanStatus } from '@pump/shared';

interface RawPlanRow {
  plan: typeof schema.shiftPlans.$inferSelect;
  templateName: string;
  startTime: string;
  endTime: string;
}

export class DrizzleShiftPlanRepository implements ShiftPlanRepository {
  constructor(private readonly db: DbExecutor) {}

  private async hydrate(
    organizationId: string,
    rows: RawPlanRow[],
  ): Promise<ShiftPlanWithAssignments[]> {
    if (rows.length === 0) return [];
    const planIds = rows.map((r) => r.plan.id);

    const [assignmentRows, terminalRows] = await Promise.all([
      this.db
        .select({
          planId: schema.shiftPlanAssignments.planId,
          duId: schema.shiftPlanAssignments.duId,
          duCode: schema.dispenserUnits.code,
          duName: schema.dispenserUnits.name,
          userId: schema.shiftPlanAssignments.userId,
          userName: schema.users.fullName,
        })
        .from(schema.shiftPlanAssignments)
        .innerJoin(
          schema.dispenserUnits,
          and(
            eq(schema.dispenserUnits.id, schema.shiftPlanAssignments.duId),
            eq(schema.dispenserUnits.organizationId, organizationId),
          ),
        )
        .innerJoin(
          schema.users,
          and(
            eq(schema.users.id, schema.shiftPlanAssignments.userId),
            eq(schema.users.organizationId, organizationId),
          ),
        )
        .where(
          and(
            eq(schema.shiftPlanAssignments.organizationId, organizationId),
            inArray(schema.shiftPlanAssignments.planId, planIds),
          ),
        ),
      this.db
        .select({
          planId: schema.shiftPlanTerminalLinks.planId,
          terminalId: schema.shiftPlanTerminalLinks.terminalId,
          terminalLabel: schema.paymentTerminals.label,
          terminalCode: schema.paymentTerminals.terminalCode,
          duId: schema.shiftPlanTerminalLinks.duId,
        })
        .from(schema.shiftPlanTerminalLinks)
        .innerJoin(
          schema.paymentTerminals,
          and(
            eq(schema.paymentTerminals.id, schema.shiftPlanTerminalLinks.terminalId),
            eq(schema.paymentTerminals.organizationId, organizationId),
          ),
        )
        .where(
          and(
            eq(schema.shiftPlanTerminalLinks.organizationId, organizationId),
            inArray(schema.shiftPlanTerminalLinks.planId, planIds),
          ),
        ),
    ]);

    const assignmentsByPlan = new Map<string, ShiftPlanAssignment[]>();
    for (const row of assignmentRows) {
      const list = assignmentsByPlan.get(row.planId) ?? [];
      list.push({
        duId: row.duId,
        duCode: row.duCode,
        duName: row.duName,
        userId: row.userId,
        userName: row.userName,
      });
      assignmentsByPlan.set(row.planId, list);
    }

    const terminalsByPlan = new Map<string, ShiftPlanTerminalLink[]>();
    for (const row of terminalRows) {
      const list = terminalsByPlan.get(row.planId) ?? [];
      list.push({
        terminalId: row.terminalId,
        terminalLabel: row.terminalLabel,
        terminalCode: row.terminalCode,
        duId: row.duId,
      });
      terminalsByPlan.set(row.planId, list);
    }

    const compareAssignments = byNaturalField<ShiftPlanAssignment>((a) => dispenserLabel(a));
    const compareTerminals = byNaturalField<ShiftPlanTerminalLink>((t) => t.terminalLabel);

    return rows.map((r) => ({
      id: r.plan.id,
      organizationId: r.plan.organizationId,
      stationId: r.plan.stationId,
      businessDate: r.plan.businessDate,
      shiftTemplateId: r.plan.shiftTemplateId,
      templateName: r.templateName,
      startTime: r.startTime,
      endTime: r.endTime,
      status: r.plan.status as ShiftPlanStatus,
      openedShiftId: r.plan.openedShiftId,
      notes: r.plan.notes,
      createdBy: r.plan.createdBy,
      updatedBy: r.plan.updatedBy,
      archivedAt: r.plan.archivedAt ? r.plan.archivedAt.toISOString() : null,
      createdAt: r.plan.createdAt.toISOString(),
      updatedAt: r.plan.updatedAt.toISOString(),
      assignments: (assignmentsByPlan.get(r.plan.id) ?? []).sort(compareAssignments),
      terminalLinks: (terminalsByPlan.get(r.plan.id) ?? []).sort(compareTerminals),
    }));
  }

  private baseSelect(organizationId: string, extraWhere: SQL[]) {
    return this.db
      .select({
        plan: schema.shiftPlans,
        templateName: schema.shiftTemplates.name,
        startTime: schema.shiftTemplates.startTime,
        endTime: schema.shiftTemplates.endTime,
      })
      .from(schema.shiftPlans)
      .innerJoin(
        schema.shiftTemplates,
        and(
          eq(schema.shiftTemplates.id, schema.shiftPlans.shiftTemplateId),
          eq(schema.shiftTemplates.organizationId, organizationId),
        ),
      )
      .where(and(eq(schema.shiftPlans.organizationId, organizationId), ...extraWhere));
  }

  async listByStationDateRange(
    organizationId: string,
    stationId: string,
    fromDate: string,
    toDate: string,
  ): Promise<ShiftPlanWithAssignments[]> {
    const rows = await this.baseSelect(organizationId, [
      eq(schema.shiftPlans.stationId, stationId),
      isNull(schema.shiftPlans.archivedAt),
      gte(schema.shiftPlans.businessDate, fromDate),
      lte(schema.shiftPlans.businessDate, toDate),
    ]).orderBy(asc(schema.shiftPlans.businessDate), asc(schema.shiftTemplates.startTime));
    return this.hydrate(organizationId, rows);
  }

  async listUpNextByStation(
    organizationId: string,
    stationId: string,
    businessDates: string[],
  ): Promise<ShiftPlanWithAssignments[]> {
    if (businessDates.length === 0) return [];
    const rows = await this.baseSelect(organizationId, [
      eq(schema.shiftPlans.stationId, stationId),
      isNull(schema.shiftPlans.archivedAt),
      eq(schema.shiftPlans.status, 'PLANNED'),
      inArray(schema.shiftPlans.businessDate, businessDates),
    ]).orderBy(asc(schema.shiftPlans.businessDate), asc(schema.shiftTemplates.startTime));
    return this.hydrate(organizationId, rows);
  }

  async listUpcomingForUser(
    organizationId: string,
    userId: string,
    fromDate: string,
    toDate: string,
    stationIds?: string[],
  ): Promise<UserUpcomingPlan[]> {
    if (stationIds && stationIds.length === 0) return [];

    const conditions = [
      eq(schema.shiftPlanAssignments.organizationId, organizationId),
      eq(schema.shiftPlanAssignments.userId, userId),
      eq(schema.shiftPlans.organizationId, organizationId),
      isNull(schema.shiftPlans.archivedAt),
      eq(schema.shiftPlans.status, 'PLANNED'),
      gte(schema.shiftPlans.businessDate, fromDate),
      lte(schema.shiftPlans.businessDate, toDate),
    ];
    if (stationIds) {
      conditions.push(inArray(schema.shiftPlans.stationId, stationIds));
    }

    const rows = await this.db
      .select({
        planId: schema.shiftPlans.id,
        stationId: schema.shiftPlans.stationId,
        stationName: schema.stations.name,
        stationCode: schema.stations.code,
        businessDate: schema.shiftPlans.businessDate,
        shiftTemplateId: schema.shiftPlans.shiftTemplateId,
        templateName: schema.shiftTemplates.name,
        startTime: schema.shiftTemplates.startTime,
        endTime: schema.shiftTemplates.endTime,
        duId: schema.dispenserUnits.id,
        duCode: schema.dispenserUnits.code,
        duName: schema.dispenserUnits.name,
      })
      .from(schema.shiftPlanAssignments)
      .innerJoin(
        schema.shiftPlans,
        and(
          eq(schema.shiftPlans.id, schema.shiftPlanAssignments.planId),
          eq(schema.shiftPlans.organizationId, organizationId),
        ),
      )
      .innerJoin(
        schema.stations,
        and(
          eq(schema.stations.id, schema.shiftPlans.stationId),
          eq(schema.stations.organizationId, organizationId),
        ),
      )
      .innerJoin(
        schema.shiftTemplates,
        and(
          eq(schema.shiftTemplates.id, schema.shiftPlans.shiftTemplateId),
          eq(schema.shiftTemplates.organizationId, organizationId),
        ),
      )
      .innerJoin(
        schema.dispenserUnits,
        and(
          eq(schema.dispenserUnits.id, schema.shiftPlanAssignments.duId),
          eq(schema.dispenserUnits.organizationId, organizationId),
        ),
      )
      .where(and(...conditions))
      .orderBy(asc(schema.shiftPlans.businessDate), asc(schema.shiftTemplates.startTime));

    const byPlan = new Map<string, UserUpcomingPlan>();
    for (const row of rows) {
      let entry = byPlan.get(row.planId);
      if (!entry) {
        entry = {
          planId: row.planId,
          stationId: row.stationId,
          stationName: row.stationName,
          stationCode: row.stationCode,
          businessDate: row.businessDate,
          shiftTemplateId: row.shiftTemplateId,
          templateName: row.templateName,
          startTime: row.startTime,
          endTime: row.endTime,
          dus: [],
        };
        byPlan.set(row.planId, entry);
      }
      entry.dus.push({ duId: row.duId, duCode: row.duCode, duName: row.duName });
    }

    const compareDus = byNaturalField<{ duCode: string; duName: string }>((d) => dispenserLabel(d));
    const result = [...byPlan.values()];
    for (const plan of result) {
      plan.dus.sort(compareDus);
    }
    return result;
  }

  async listActiveStations(organizationId: string): Promise<{ id: string; settings: unknown }[]> {
    return this.db
      .select({
        id: schema.stations.id,
        settings: schema.stations.settings,
      })
      .from(schema.stations)
      .where(
        and(eq(schema.stations.organizationId, organizationId), eq(schema.stations.isActive, true)),
      );
  }

  async findById(
    organizationId: string,
    planId: string,
    options?: { forUpdate?: boolean },
  ): Promise<ShiftPlanWithAssignments | null> {
    if (options?.forUpdate) {
      // Lock only shift_plans (never joined tables) before reading hydrated state.
      const locked = await this.db
        .select({ id: schema.shiftPlans.id })
        .from(schema.shiftPlans)
        .where(
          and(
            eq(schema.shiftPlans.organizationId, organizationId),
            eq(schema.shiftPlans.id, planId),
          ),
        )
        .for('update')
        .limit(1);
      if (locked.length === 0) return null;
    }
    const rows = await this.baseSelect(organizationId, [eq(schema.shiftPlans.id, planId)]).limit(1);
    const hydrated = await this.hydrate(organizationId, rows);
    return hydrated[0] ?? null;
  }

  async findActiveBySlot(
    organizationId: string,
    stationId: string,
    businessDate: string,
    shiftTemplateId: string,
  ): Promise<ShiftPlanWithAssignments | null> {
    const rows = await this.baseSelect(organizationId, [
      eq(schema.shiftPlans.stationId, stationId),
      eq(schema.shiftPlans.businessDate, businessDate),
      eq(schema.shiftPlans.shiftTemplateId, shiftTemplateId),
      isNull(schema.shiftPlans.archivedAt),
    ]).limit(1);
    const hydrated = await this.hydrate(organizationId, rows);
    return hydrated[0] ?? null;
  }

  async create(input: CreateShiftPlanRecordInput): Promise<ShiftPlanWithAssignments | null> {
    const now = new Date(input.nowIso);
    const inserted = (await this.db.execute(sql`
      INSERT INTO shift_plans (
        id,
        organization_id,
        station_id,
        business_date,
        shift_template_id,
        status,
        notes,
        created_by,
        created_at,
        updated_at
      )
      VALUES (
        ${input.id},
        ${input.organizationId},
        ${input.stationId},
        ${input.businessDate},
        ${input.shiftTemplateId},
        ${input.status},
        ${input.notes},
        ${input.createdBy},
        ${input.nowIso}::timestamp,
        ${input.nowIso}::timestamp
      )
      ON CONFLICT (organization_id, station_id, business_date, shift_template_id)
        WHERE archived_at IS NULL
      DO NOTHING
      RETURNING id
    `)) as unknown as { id: string }[];
    if (inserted.length === 0) return null;

    if (input.assignments.length > 0) {
      await this.db.insert(schema.shiftPlanAssignments).values(
        input.assignments.map((a) => ({
          organizationId: input.organizationId,
          planId: input.id,
          duId: a.duId,
          userId: a.userId,
          createdAt: now,
        })),
      );
    }

    if (input.terminalLinks.length > 0) {
      await this.db.insert(schema.shiftPlanTerminalLinks).values(
        input.terminalLinks.map((t) => ({
          organizationId: input.organizationId,
          planId: input.id,
          terminalId: t.terminalId,
          duId: t.duId,
          createdAt: now,
        })),
      );
    }

    const created = await this.findById(input.organizationId, input.id);
    if (!created) {
      throw new Error(`Shift plan ${input.id} could not be reloaded after insert`);
    }
    return created;
  }

  async update(
    organizationId: string,
    planId: string,
    patch: UpdateShiftPlanPatch,
    children?: UpdateShiftPlanChildren,
  ): Promise<ShiftPlanWithAssignments | null> {
    const now = new Date(patch.updatedAt);
    const updatedRows = await this.db
      .update(schema.shiftPlans)
      .set({
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
        updatedBy: patch.updatedBy,
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.shiftPlans.organizationId, organizationId),
          eq(schema.shiftPlans.id, planId),
          ne(schema.shiftPlans.status, 'OPENED'),
          isNull(schema.shiftPlans.archivedAt),
        ),
      )
      .returning({ id: schema.shiftPlans.id });
    if (updatedRows.length === 0) return null;

    if (children?.assignments !== undefined) {
      await this.db
        .delete(schema.shiftPlanAssignments)
        .where(
          and(
            eq(schema.shiftPlanAssignments.organizationId, organizationId),
            eq(schema.shiftPlanAssignments.planId, planId),
          ),
        );
      if (children.assignments.length > 0) {
        await this.db.insert(schema.shiftPlanAssignments).values(
          children.assignments.map((a) => ({
            organizationId,
            planId,
            duId: a.duId,
            userId: a.userId,
            createdAt: now,
          })),
        );
      }
    }

    if (children?.terminalLinks !== undefined) {
      await this.db
        .delete(schema.shiftPlanTerminalLinks)
        .where(
          and(
            eq(schema.shiftPlanTerminalLinks.organizationId, organizationId),
            eq(schema.shiftPlanTerminalLinks.planId, planId),
          ),
        );
      if (children.terminalLinks.length > 0) {
        await this.db.insert(schema.shiftPlanTerminalLinks).values(
          children.terminalLinks.map((t) => ({
            organizationId,
            planId,
            terminalId: t.terminalId,
            duId: t.duId,
            createdAt: now,
          })),
        );
      }
    }

    const updated = await this.findById(organizationId, planId);
    if (!updated) {
      throw new Error(`Shift plan ${planId} could not be reloaded after update`);
    }
    return updated;
  }

  async archive(
    organizationId: string,
    planId: string,
    updatedBy: string | null,
    archivedAt: string,
  ): Promise<boolean> {
    const ts = new Date(archivedAt);
    const archivedRows = await this.db
      .update(schema.shiftPlans)
      .set({ archivedAt: ts, updatedBy, updatedAt: ts })
      .where(
        and(
          eq(schema.shiftPlans.organizationId, organizationId),
          eq(schema.shiftPlans.id, planId),
          ne(schema.shiftPlans.status, 'OPENED'),
          isNull(schema.shiftPlans.archivedAt),
        ),
      )
      .returning({ id: schema.shiftPlans.id });
    return archivedRows.length > 0;
  }

  async markOpened(
    organizationId: string,
    stationId: string,
    planId: string,
    shiftId: string,
    updatedBy: string | null,
    updatedAt: string,
  ): Promise<boolean> {
    const updatedRows = await this.db
      .update(schema.shiftPlans)
      .set({
        status: 'OPENED',
        openedShiftId: shiftId,
        updatedBy,
        updatedAt: new Date(updatedAt),
      })
      .where(
        and(
          eq(schema.shiftPlans.organizationId, organizationId),
          eq(schema.shiftPlans.stationId, stationId),
          eq(schema.shiftPlans.id, planId),
          isNull(schema.shiftPlans.archivedAt),
          eq(schema.shiftPlans.status, 'PLANNED'),
        ),
      )
      .returning({ id: schema.shiftPlans.id });
    return updatedRows.length > 0;
  }

  async reopenFromCancelledShift(
    organizationId: string,
    shiftId: string,
    updatedBy: string | null,
    updatedAt: string,
  ): Promise<ReopenedShiftPlan | null> {
    const reopened = await this.db
      .update(schema.shiftPlans)
      .set({
        status: 'PLANNED',
        openedShiftId: null,
        updatedBy,
        updatedAt: new Date(updatedAt),
      })
      .where(
        and(
          eq(schema.shiftPlans.organizationId, organizationId),
          eq(schema.shiftPlans.openedShiftId, shiftId),
          eq(schema.shiftPlans.status, 'OPENED'),
        ),
      )
      .returning({
        id: schema.shiftPlans.id,
        stationId: schema.shiftPlans.stationId,
      });
    return reopened[0] ?? null;
  }
}

export class DrizzleShiftPlanResourceReader implements ShiftPlanResourceReader {
  constructor(private readonly db: DbExecutor) {}

  async findActiveTemplates(
    organizationId: string,
    templateIds: string[],
  ): Promise<Map<string, { id: string; name: string; startTime: string; endTime: string }>> {
    if (templateIds.length === 0) return new Map();
    const rows = await this.db
      .select({
        id: schema.shiftTemplates.id,
        name: schema.shiftTemplates.name,
        startTime: schema.shiftTemplates.startTime,
        endTime: schema.shiftTemplates.endTime,
      })
      .from(schema.shiftTemplates)
      .where(
        and(
          eq(schema.shiftTemplates.organizationId, organizationId),
          eq(schema.shiftTemplates.isActive, true),
          inArray(schema.shiftTemplates.id, templateIds),
        ),
      );
    return new Map(rows.map((r) => [r.id, r]));
  }

  async findActiveTerminalIds(
    organizationId: string,
    stationId: string,
    terminalIds: string[],
  ): Promise<Set<string>> {
    if (terminalIds.length === 0) return new Set();
    const rows = await this.db
      .select({ id: schema.paymentTerminals.id })
      .from(schema.paymentTerminals)
      .where(
        and(
          eq(schema.paymentTerminals.organizationId, organizationId),
          eq(schema.paymentTerminals.stationId, stationId),
          eq(schema.paymentTerminals.isActive, true),
          inArray(schema.paymentTerminals.id, terminalIds),
        ),
      );
    return new Set(rows.map((r) => r.id));
  }
}
