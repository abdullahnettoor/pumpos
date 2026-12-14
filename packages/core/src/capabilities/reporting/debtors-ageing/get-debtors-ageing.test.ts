import { describe, expect, it } from 'vite-plus/test';
import { FixedClock, SequentialIdGenerator } from '../../../kernel/index.js';
import type { ExecutionContext } from '../../../kernel/index.js';
import { GetDebtorsAgeing } from './get-debtors-ageing.js';
import type { DebtorsAgeingQuery, DebtorsAgeingReader } from './ports.js';

const ctx: ExecutionContext = {
  organizationId: 'org-1',
  stationId: 'st-1',
  businessDayId: null,
  actorId: null,
  timeZone: 'UTC',
  businessDayStartsAt: '00:00',
  correlationId: null,
  clock: new FixedClock(new Date('2026-12-09T10:00:00Z')),
  ids: new SequentialIdGenerator('da'),
};

describe('GetDebtorsAgeing', () => {
  it('passes stationId and filters to the reader', async () => {
    let received: DebtorsAgeingQuery | undefined;
    const reader: DebtorsAgeingReader = {
      read: async (q) => {
        received = q;
        return { rows: [] };
      },
    };
    const result = await new GetDebtorsAgeing(reader).execute(
      {
        stationId: 'st-1',
        asOf: '2026-12-09',
        customerType: 'Credit',
        bucket: '31-60',
        overLimit: true,
      },
      ctx,
    );
    expect(result.success).toBe(true);
    expect(received).toMatchObject({
      organizationId: 'org-1',
      stationId: 'st-1',
      asOf: '2026-12-09',
      customerType: 'Credit',
      bucket: '31-60',
      overLimit: true,
    });
  });

  it('rejects invalid UUID and bucket inputs', async () => {
    const reader: DebtorsAgeingReader = { read: async () => ({ rows: [] }) };
    expect(
      (await new GetDebtorsAgeing(reader).execute({ stationId: 'st-1', customerId: 'bad' }, ctx))
        .success,
    ).toBe(false);
    expect(
      (
        await new GetDebtorsAgeing(reader).execute(
          { stationId: 'st-1', bucket: 'bad' as never },
          ctx,
        )
      ).success,
    ).toBe(false);
  });
});
