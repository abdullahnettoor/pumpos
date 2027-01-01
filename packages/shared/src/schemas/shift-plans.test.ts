import { describe, expect, it } from 'vite-plus/test';
import {
  copyShiftPlansBodySchema,
  createShiftPlanBodySchema,
  listShiftPlansQuerySchema,
  updateShiftPlanBodySchema,
} from './shift-plans.js';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';
const U4 = '44444444-4444-4444-8444-444444444444';

describe('shift-plans schemas', () => {
  it('accepts valid create payload including null-DU shared terminal link', () => {
    const parsed = createShiftPlanBodySchema.safeParse({
      stationId: U1,
      businessDate: '2027-01-01',
      shiftTemplateId: U2,
      assignments: [{ duId: U3, userId: U4 }],
      terminalLinks: [{ terminalId: U1, duId: null }],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects empty assignments and invalid dates', () => {
    expect(
      createShiftPlanBodySchema.safeParse({
        stationId: U1,
        businessDate: '2027-02-30',
        shiftTemplateId: U2,
        assignments: [{ duId: U3, userId: U4 }],
      }).success,
    ).toBe(false);

    expect(
      createShiftPlanBodySchema.safeParse({
        stationId: U1,
        businessDate: '2027-01-01',
        shiftTemplateId: U2,
        assignments: [],
      }).success,
    ).toBe(false);
  });

  it('accepts PLANNED/SKIPPED status updates and rejects OPENED or empty update', () => {
    expect(updateShiftPlanBodySchema.safeParse({ status: 'SKIPPED' }).success).toBe(true);
    expect(updateShiftPlanBodySchema.safeParse({ status: 'PLANNED' }).success).toBe(true);
    expect(updateShiftPlanBodySchema.safeParse({ status: 'OPENED' }).success).toBe(false);
    expect(updateShiftPlanBodySchema.safeParse({}).success).toBe(false);
  });

  it('enforces max 31 inclusive days and chronological order on list query', () => {
    expect(
      listShiftPlansQuerySchema.safeParse({
        stationId: U1,
        from: '2027-01-01',
        to: '2027-01-31',
      }).success,
    ).toBe(true);

    expect(
      listShiftPlansQuerySchema.safeParse({
        stationId: U1,
        from: '2027-01-01',
        to: '2027-02-01',
      }).success,
    ).toBe(false);

    expect(
      listShiftPlansQuerySchema.safeParse({
        stationId: U1,
        from: '2027-01-10',
        to: '2027-01-05',
      }).success,
    ).toBe(false);
  });

  it('validates copy modes', () => {
    expect(
      copyShiftPlansBodySchema.safeParse({
        stationId: U1,
        mode: 'week',
        sourceStartDate: '2027-01-01',
        targetStartDate: '2027-01-08',
      }).success,
    ).toBe(true);

    expect(
      copyShiftPlansBodySchema.safeParse({
        stationId: U1,
        mode: 'month',
        sourceStartDate: '2027-01-01',
        targetStartDate: '2027-02-01',
      }).success,
    ).toBe(false);
  });
});
