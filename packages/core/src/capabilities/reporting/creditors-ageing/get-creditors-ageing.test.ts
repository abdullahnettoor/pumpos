import { describe, expect, it } from 'vite-plus/test';
import { FixedClock, SequentialIdGenerator } from '../../../kernel/index.js';
import type { ExecutionContext } from '../../../kernel/index.js';
import { GetCreditorsAgeing } from './get-creditors-ageing.js';
import type { CreditorsAgeingQuery, CreditorsAgeingReader } from './ports.js';

const ctx: ExecutionContext = {
  organizationId: 'org-1',
  stationId: 'st-1',
  businessDayId: null,
  actorId: null,
  timeZone: 'UTC',
  businessDayStartsAt: '00:00',
  correlationId: null,
  clock: new FixedClock(new Date('2026-12-09T10:00:00Z')),
  ids: new SequentialIdGenerator('ca'),
};

describe('GetCreditorsAgeing', () => {
  it('passes stationId and filters to the reader', async () => {
    let received: CreditorsAgeingQuery | undefined;
    const reader: CreditorsAgeingReader = {
      read: async (q) => {
        received = q;
        return { rows: [] };
      },
    };
    const result = await new GetCreditorsAgeing(reader).execute(
      {
        stationId: 'st-1',
        asOf: '2026-12-09',
        supplierId: '00000000-0000-4000-8000-000000000001',
        bucket: '61-90',
      },
      ctx,
    );
    expect(result.success).toBe(true);
    expect(received).toMatchObject({
      organizationId: 'org-1',
      stationId: 'st-1',
      asOf: '2026-12-09',
      supplierId: '00000000-0000-4000-8000-000000000001',
      bucket: '61-90',
    });
  });

  it('rejects invalid UUID and bucket inputs', async () => {
    const reader: CreditorsAgeingReader = { read: async () => ({ rows: [] }) };
    expect(
      (await new GetCreditorsAgeing(reader).execute({ stationId: 'st-1', supplierId: 'bad' }, ctx))
        .success,
    ).toBe(false);
    expect(
      (
        await new GetCreditorsAgeing(reader).execute(
          { stationId: 'st-1', bucket: 'bad' as never },
          ctx,
        )
      ).success,
    ).toBe(false);
  });
});
