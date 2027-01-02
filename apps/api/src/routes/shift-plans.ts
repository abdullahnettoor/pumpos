import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { schema, type DbClient } from '@pump/db';
import {
  ArchiveShiftPlan,
  CopyShiftPlans,
  CreateShiftPlan,
  UpdateShiftPlan,
  UpdateShiftPlanStatus,
} from '@pump/core';
import {
  businessDateSettings,
  can,
  copyShiftPlansBodySchema,
  createShiftPlanBodySchema,
  detectShiftPlanConflicts,
  isAuthorizedForStation,
  listShiftPlansQuerySchema,
  resolveBusinessDate,
  shiftBusinessDate,
  upNextShiftPlansQuerySchema,
  updateShiftPlanBodySchema,
} from '@pump/shared';
import type { AuthenticatedPrincipal } from '../infra/authenticated-principal.js';
import { buildContext } from '../infra/context.js';
import { authorizeRowStation } from '../infra/row-station.js';
import { isUuid } from '../infra/is-uuid.js';
import { sendResult } from '../infra/send-result.js';
import { loadStationClock, stationNotFound } from '../infra/station-clock.js';
import { requireStationRead } from '../infra/station-read-guard.js';
import { runInTransaction } from '../infra/transaction.js';
import { writePolicyGuard } from '../infra/write-policy-guard.js';
import { validateJson, validateParams } from '../utils/validator.js';
import { DrizzleDispenserRepository } from '../infra/repositories/setup-repositories.js';
import {
  DrizzleShiftPlanRepository,
  DrizzleShiftPlanResourceReader,
} from '../infra/repositories/shift-plan-repository.js';
import { DrizzleStaffDirectory } from '../infra/repositories/station-ops-repositories.js';
import { DrizzleTenantReferenceReader } from '../infra/repositories/tenant-reference-reader.js';

type Variables = {
  db: DbClient;
  user: AuthenticatedPrincipal;
};

const planIdParamSchema = z.object({
  planId: z.string().uuid('planId must be a valid UUID'),
});

type ShiftPlansEnv = { Variables: Variables };

function requireShiftPlanWrite(c: Context<ShiftPlansEnv>, stationId?: string): Response | null {
  const user = c.var.user;
  if (!can(user, 'shifts.plan')) {
    return c.json(
      {
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions to plan shifts' },
      },
      403,
    );
  }
  if (
    stationId &&
    !isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })
  ) {
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }
  return null;
}

async function authorizeShiftPlanRow(
  c: Context<ShiftPlansEnv>,
  planId: string,
): Promise<{ stationId: string } | Response> {
  const auth = await authorizeRowStation(c.var.db, c.var.user, schema.shiftPlans, planId);
  if (!auth.authorized) {
    if (auth.reason === 'NOT_FOUND') {
      return c.json(
        { success: false, error: { code: 'NOT_FOUND', message: 'Shift plan not found' } },
        404,
      );
    }
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }
  return { stationId: auth.stationId };
}

export const shiftPlansRouter = new Hono<ShiftPlansEnv>();

// GET /api/shifts/plans?stationId&from&to
shiftPlansRouter.get('/plans', async (c) => {
  const scope = requireStationRead(
    c,
    'pages.shifts',
    'Insufficient permissions to view shift plans',
  );
  if (scope instanceof Response) return scope;
  if (!isUuid(scope.stationId)) return stationNotFound(c);

  const parsedQuery = listShiftPlansQuerySchema.safeParse({
    stationId: scope.stationId,
    from: c.req.query('from'),
    to: c.req.query('to'),
  });
  if (!parsedQuery.success) {
    return c.json(
      {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message:
            parsedQuery.error.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join(', ') ||
            'Invalid query parameters',
        },
      },
      400,
    );
  }
  const { stationId, from, to } = parsedQuery.data;

  const db = c.var.db;
  const user = c.var.user;
  const clock = await loadStationClock(db, user.organizationId, stationId);
  if (!clock) return stationNotFound(c);

  const repo = new DrizzleShiftPlanRepository(db);
  const windowPlans = await repo.listByStationDateRange(
    user.organizationId,
    stationId,
    shiftBusinessDate(from, -1),
    shiftBusinessDate(to, 1),
  );
  const allWarnings = detectShiftPlanConflicts(windowPlans, clock.businessDayStartsAt ?? '00:00');
  const plans = windowPlans.filter((p) => p.businessDate >= from && p.businessDate <= to);
  const planIds = new Set(plans.map((p) => p.id));
  const warnings = allWarnings.filter((w) => planIds.has(w.planId));

  return c.json({ success: true, data: { plans, warnings } });
});

// GET /api/shifts/plans/up-next?stationId
// Registered before any parameterized /plans/:planId route.
shiftPlansRouter.get('/plans/up-next', async (c) => {
  const scope = requireStationRead(
    c,
    'pages.shifts',
    'Insufficient permissions to view shift plans',
  );
  if (scope instanceof Response) return scope;
  if (!isUuid(scope.stationId)) return stationNotFound(c);

  const parsedQuery = upNextShiftPlansQuerySchema.safeParse({ stationId: scope.stationId });
  if (!parsedQuery.success) {
    return c.json(
      {
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'stationId must be a valid UUID' },
      },
      400,
    );
  }
  const { stationId } = parsedQuery.data;

  const db = c.var.db;
  const user = c.var.user;
  const clock = await loadStationClock(db, user.organizationId, stationId);
  if (!clock) return stationNotFound(c);

  const today = resolveBusinessDate({
    timeZone: clock.timeZone,
    dayStartsAt: clock.businessDayStartsAt,
  });
  const repo = new DrizzleShiftPlanRepository(db);
  let plans = await repo.listUpNextByStation(user.organizationId, stationId, [today]);
  if (plans.length === 0) {
    plans = await repo.listUpNextByStation(user.organizationId, stationId, [
      shiftBusinessDate(today, 1),
    ]);
  }

  return c.json({ success: true, data: { plans } });
});

// GET /api/shifts/my-upcoming-plans
// Authenticated self-scoped read for the caller's next 7 Business Days across
// their assigned active stations. Zero financial, notes, or other-staff fields.
shiftPlansRouter.get('/my-upcoming-plans', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const repo = new DrizzleShiftPlanRepository(db);

  const stationRows = await repo.listActiveStations(user.organizationId);

  const allowedStations = stationRows.filter((s) =>
    isAuthorizedForStation(user, { organizationId: user.organizationId, stationId: s.id }),
  );
  if (allowedStations.length === 0) {
    return c.json({ success: true, data: { plans: [] } });
  }

  const now = new Date();
  const windowByStation = new Map<string, { from: string; to: string }>();
  let minFrom: string | null = null;
  let maxTo: string | null = null;

  for (const station of allowedStations) {
    const clock = businessDateSettings(station.settings ?? null);
    const from = resolveBusinessDate({
      now,
      timeZone: clock.timeZone,
      dayStartsAt: clock.dayStartsAt,
    });
    const to = shiftBusinessDate(from, 6);
    windowByStation.set(station.id, { from, to });
    if (minFrom === null || from < minFrom) minFrom = from;
    if (maxTo === null || to > maxTo) maxTo = to;
  }

  const rawPlans = await repo.listUpcomingForUser(
    user.organizationId,
    user.id,
    minFrom!,
    maxTo!,
    allowedStations.map((s) => s.id),
  );
  const plans = rawPlans.filter((plan) => {
    const win = windowByStation.get(plan.stationId);
    return win !== undefined && plan.businessDate >= win.from && plan.businessDate <= win.to;
  });

  return c.json({ success: true, data: { plans } });
});

// POST /api/shifts/plans
shiftPlansRouter.post(
  '/plans',
  writePolicyGuard('POST /shifts/plans'),
  validateJson(createShiftPlanBodySchema),
  async (c) => {
    const user = c.var.user;
    const body = c.req.valid('json');
    const denied = requireShiftPlanWrite(c, body.stationId);
    if (denied) return denied;
    const db = c.var.db;
    const clock = await loadStationClock(db, user.organizationId, body.stationId);
    if (!clock) return stationNotFound(c);

    const result = await runInTransaction(db, (tx, events) =>
      new CreateShiftPlan({
        references: new DrizzleTenantReferenceReader(tx),
        shiftPlans: new DrizzleShiftPlanRepository(tx),
        dispensers: new DrizzleDispenserRepository(tx),
        staff: new DrizzleStaffDirectory(tx),
        resources: new DrizzleShiftPlanResourceReader(tx),
        events,
      }).execute(body, buildContext(user, { stationId: body.stationId, ...clock })),
    );
    return sendResult(c, result);
  },
);

// POST /api/shifts/plans/copy
shiftPlansRouter.post(
  '/plans/copy',
  writePolicyGuard('POST /shifts/plans/copy'),
  validateJson(copyShiftPlansBodySchema),
  async (c) => {
    const user = c.var.user;
    const body = c.req.valid('json');
    const denied = requireShiftPlanWrite(c, body.stationId);
    if (denied) return denied;
    const db = c.var.db;
    const clock = await loadStationClock(db, user.organizationId, body.stationId);
    if (!clock) return stationNotFound(c);

    const result = await runInTransaction(db, (tx, events) =>
      new CopyShiftPlans({
        references: new DrizzleTenantReferenceReader(tx),
        shiftPlans: new DrizzleShiftPlanRepository(tx),
        dispensers: new DrizzleDispenserRepository(tx),
        staff: new DrizzleStaffDirectory(tx),
        resources: new DrizzleShiftPlanResourceReader(tx),
        events,
      }).execute(body, buildContext(user, { stationId: body.stationId, ...clock })),
    );
    return sendResult(c, result);
  },
);

// PATCH /api/shifts/plans/:planId
shiftPlansRouter.patch(
  '/plans/:planId',
  writePolicyGuard('PATCH /shifts/plans/:planId'),
  validateParams(planIdParamSchema),
  validateJson(updateShiftPlanBodySchema),
  async (c) => {
    const user = c.var.user;
    const denied = requireShiftPlanWrite(c);
    if (denied) return denied;
    const { planId } = c.req.valid('param');
    const body = c.req.valid('json');
    const db = c.var.db;
    const auth = await authorizeShiftPlanRow(c, planId);
    if (auth instanceof Response) return auth;
    const clock = await loadStationClock(db, user.organizationId, auth.stationId);
    if (!clock) return stationNotFound(c);

    const isStatusOnly =
      body.status !== undefined &&
      body.assignments === undefined &&
      body.terminalLinks === undefined &&
      body.notes === undefined;

    const result = isStatusOnly
      ? await runInTransaction(db, (tx, events) =>
          new UpdateShiftPlanStatus({
            shiftPlans: new DrizzleShiftPlanRepository(tx),
            events,
          }).execute(
            { planId, status: body.status! },
            buildContext(user, { stationId: auth.stationId, ...clock }),
          ),
        )
      : await runInTransaction(db, (tx, events) =>
          new UpdateShiftPlan({
            shiftPlans: new DrizzleShiftPlanRepository(tx),
            dispensers: new DrizzleDispenserRepository(tx),
            staff: new DrizzleStaffDirectory(tx),
            resources: new DrizzleShiftPlanResourceReader(tx),
            events,
          }).execute(
            { ...body, planId },
            buildContext(user, { stationId: auth.stationId, ...clock }),
          ),
        );
    return sendResult(c, result);
  },
);

// DELETE /api/shifts/plans/:planId
shiftPlansRouter.delete(
  '/plans/:planId',
  writePolicyGuard('DELETE /shifts/plans/:planId'),
  validateParams(planIdParamSchema),
  async (c) => {
    const user = c.var.user;
    const denied = requireShiftPlanWrite(c);
    if (denied) return denied;
    const { planId } = c.req.valid('param');
    const db = c.var.db;
    const auth = await authorizeShiftPlanRow(c, planId);
    if (auth instanceof Response) return auth;

    const result = await runInTransaction(db, (tx, events) =>
      new ArchiveShiftPlan({
        shiftPlans: new DrizzleShiftPlanRepository(tx),
        events,
      }).execute({ planId }, buildContext(user, { stationId: auth.stationId })),
    );
    return sendResult(c, result);
  },
);
