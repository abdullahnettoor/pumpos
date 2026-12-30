import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import type { Role } from '@pump/shared';
import { schema } from '@pump/db';
import { stationSetupRouter } from './station-setup.js';

const ORG_ID = '00000000-0000-4000-8000-000000000001';
const USER_ID = '00000000-0000-4000-8000-000000000002';
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000010';
const SHIFT_ID = '00000000-0000-4000-8000-000000000020';

type TemplateRow = typeof schema.shiftTemplates.$inferSelect;

function makeTemplateDb(
  opts: { referenced?: boolean; fkErrorOnDelete?: boolean; initial?: TemplateRow[] } = {},
) {
  const templates: TemplateRow[] = [...(opts.initial ?? [])];
  const events: Array<{ eventType: string; aggregateId: string }> = [];
  let txCount = 0;
  let lockCount = 0;

  const makeHandle = (isTx: boolean) => ({
    select(fields?: Record<string, unknown>) {
      return {
        from(table: unknown) {
          const rowsForTable = () => {
            if (table === schema.organizations) {
              return [
                {
                  subscriptionPlan: 'CORE',
                  subscriptionStatus: 'ACTIVE',
                  accessUntil: null,
                  suspendedAt: null,
                },
              ];
            }
            if (table === schema.stations) {
              return [{ value: 1 }];
            }
            if (table === schema.shiftTemplates) {
              return templates.length > 0 ? [templates[0]] : [];
            }
            if (table === schema.shifts && fields && 'id' in fields) {
              return opts.referenced ? [{ id: SHIFT_ID }] : [];
            }
            return [];
          };
          return {
            where() {
              const rows = rowsForTable();
              const promise = Promise.resolve(rows);
              return Object.assign(promise, {
                limit() {
                  const limited = Promise.resolve(rows);
                  return Object.assign(limited, {
                    for(mode: string) {
                      if (mode === 'update' && table === schema.shiftTemplates) lockCount += 1;
                      return Promise.resolve(rows);
                    },
                  });
                },
              });
            },
          };
        },
      };
    },
    insert(table: unknown) {
      return {
        values(row: any) {
          if (table === schema.events) {
            if (!isTx) throw new Error('Expected outbox event insert inside transaction');
            const list = Array.isArray(row) ? row : [row];
            for (const item of list) {
              events.push({
                eventType: item.eventType ?? item.event_type ?? 'unknown',
                aggregateId: item.aggregateId ?? item.entityId ?? '',
              });
            }
            return Promise.resolve();
          }
          if (table === schema.shiftTemplates) {
            return {
              onConflictDoUpdate({ set }: { set: Partial<TemplateRow> }) {
                if (!isTx) throw new Error('Expected shift template write inside transaction');
                if (templates.length > 0) {
                  templates[0] = { ...templates[0], ...set };
                } else {
                  templates.push({ ...row, ...set });
                }
                return Promise.resolve();
              },
            };
          }
          return Promise.resolve();
        },
      };
    },
    delete(table: unknown) {
      return {
        where() {
          return {
            returning() {
              if (table === schema.shiftTemplates) {
                if (!isTx) throw new Error('Expected shift template delete inside transaction');
                if (opts.fkErrorOnDelete) {
                  const err = new Error('foreign key violation') as Error & {
                    cause?: { code: string };
                  };
                  err.cause = { code: '23503' };
                  return Promise.reject(err);
                }
                const removed = templates.splice(0, 1);
                return Promise.resolve(removed.map((r) => ({ id: r.id })));
              }
              return Promise.resolve([]);
            },
          };
        },
      };
    },
    async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      txCount += 1;
      return fn(makeHandle(true));
    },
  });

  return {
    db: makeHandle(false),
    templates,
    events,
    getTxCount: () => txCount,
    getLockCount: () => lockCount,
  };
}

function makeApp(db: any, role: Role = 'Owner') {
  const app = new Hono<any>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: USER_ID,
      organizationId: ORG_ID,
      role,
      permissions: undefined,
      assignedStationIds: [],
    });
    c.set('access', { mode: 'ACTIVE', capabilities: new Set() });
    await next();
  });
  app.route('/setup', stationSetupRouter);
  return app;
}

const seedTemplate = (): TemplateRow => ({
  id: TEMPLATE_ID,
  organizationId: ORG_ID,
  name: 'Morning Shift',
  startTime: '06:00',
  endTime: '14:00',
  isActive: true,
});

describe('PUT /setup/shift-templates/:id', () => {
  it('updates inside runInTransaction and records SHIFT_TEMPLATE_UPDATED in the outbox', async () => {
    const fake = makeTemplateDb({ initial: [seedTemplate()] });
    const app = makeApp(fake.db);

    const res = await app.request(`/setup/shift-templates/${TEMPLATE_ID}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Day Shift',
        startTime: '06:00',
        endTime: '18:00',
        isActive: false,
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      success: true,
      data: {
        id: TEMPLATE_ID,
        name: 'Day Shift',
        startTime: '06:00',
        endTime: '18:00',
        isActive: false,
      },
    });
    expect(fake.getTxCount()).toBe(1);
    expect(fake.templates[0]).toMatchObject({
      name: 'Day Shift',
      endTime: '18:00',
      isActive: false,
    });
    expect(fake.events.map((e) => e.eventType)).toEqual(['SHIFT_TEMPLATE_UPDATED']);
  });

  it('refuses users without station.manage', async () => {
    const fake = makeTemplateDb({ initial: [seedTemplate()] });
    const app = makeApp(fake.db, 'Staff');

    const res = await app.request(`/setup/shift-templates/${TEMPLATE_ID}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Changed' }),
    });

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(fake.getTxCount()).toBe(0);
  });

  it('returns 404 when the template does not exist in the organization', async () => {
    const fake = makeTemplateDb({ initial: [] });
    const app = makeApp(fake.db);

    const res = await app.request(`/setup/shift-templates/${TEMPLATE_ID}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Missing' }),
    });

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(fake.events).toHaveLength(0);
  });

  it('returns 400 for an invalid UUID param', async () => {
    const fake = makeTemplateDb({ initial: [seedTemplate()] });
    const app = makeApp(fake.db);

    const res = await app.request('/setup/shift-templates/not-a-uuid', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bad' }),
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(fake.getTxCount()).toBe(0);
  });

  it('accepts non-RFC4122 GUIDs used in fixtures and validates JSON body at the edge', async () => {
    const fixtureId = '00000000-0000-0000-0000-00000000e110';
    const fake = makeTemplateDb({ initial: [{ ...seedTemplate(), id: fixtureId }] });
    const app = makeApp(fake.db);

    const badBody = await app.request(`/setup/shift-templates/${fixtureId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startTime: '25:99' }),
    });

    expect(badBody.status).toBe(400);
    expect(await badBody.json()).toMatchObject({
      success: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(fake.getTxCount()).toBe(0);

    const okRes = await app.request(`/setup/shift-templates/${fixtureId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Fixture Shift' }),
    });
    expect(okRes.status).toBe(200);
  });
});

describe('DELETE /setup/shift-templates/:id', () => {
  it('locks the template row and returns 409 CONFLICT when referenced by shifts', async () => {
    const fake = makeTemplateDb({ initial: [seedTemplate()], referenced: true });
    const app = makeApp(fake.db);

    const res = await app.request(`/setup/shift-templates/${TEMPLATE_ID}`, {
      method: 'DELETE',
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as {
      success: boolean;
      error: { code: string; message: string };
    };
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('CONFLICT');
    expect(body.error.message).toMatch(/deactivate/i);
    expect(fake.getTxCount()).toBe(1);
    expect(fake.getLockCount()).toBe(1);
    expect(fake.templates).toHaveLength(1);
    expect(fake.events).toHaveLength(0);
  });

  it('maps a concurrent FK violation (23503) to 409 CONFLICT', async () => {
    const fake = makeTemplateDb({
      initial: [seedTemplate()],
      referenced: false,
      fkErrorOnDelete: true,
    });
    const app = makeApp(fake.db);

    const res = await app.request(`/setup/shift-templates/${TEMPLATE_ID}`, {
      method: 'DELETE',
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as {
      success: boolean;
      error: { code: string; message: string };
    };
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('CONFLICT');
    expect(body.error.message).toMatch(/deactivate/i);
    expect(fake.getLockCount()).toBe(1);
  });

  it('returns 404 when deleting a missing template', async () => {
    const fake = makeTemplateDb({ initial: [] });
    const app = makeApp(fake.db);

    const res = await app.request(`/setup/shift-templates/${TEMPLATE_ID}`, {
      method: 'DELETE',
    });

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('returns 400 for an invalid UUID param on delete', async () => {
    const fake = makeTemplateDb({ initial: [seedTemplate()] });
    const app = makeApp(fake.db);

    const res = await app.request('/setup/shift-templates/not-a-uuid', {
      method: 'DELETE',
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(fake.getTxCount()).toBe(0);
  });

  it('deletes inside runInTransaction when unreferenced and emits SHIFT_TEMPLATE_DELETED', async () => {
    const fake = makeTemplateDb({ initial: [seedTemplate()], referenced: false });
    const app = makeApp(fake.db);

    const res = await app.request(`/setup/shift-templates/${TEMPLATE_ID}`, {
      method: 'DELETE',
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: true,
      data: { id: TEMPLATE_ID },
    });
    expect(fake.getTxCount()).toBe(1);
    expect(fake.getLockCount()).toBe(1);
    expect(fake.templates).toHaveLength(0);
    expect(fake.events.map((e) => e.eventType)).toEqual(['SHIFT_TEMPLATE_DELETED']);
  });
});
