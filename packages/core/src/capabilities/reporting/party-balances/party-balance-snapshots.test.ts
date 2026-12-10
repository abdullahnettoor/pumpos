import { describe, expect, it } from 'vite-plus/test';
import {
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  SequentialIdGenerator,
} from '../../../kernel/index.js';
import type { ExecutionContext } from '../../../kernel/index.js';
import type {
  PartyBalanceSnapshot,
  PartyBalanceSnapshotReader,
  PartyBalanceSnapshotRepository,
} from './ports.js';
import { WritePartyBalanceSnapshot } from './write-party-balance-snapshot.js';
import { BackfillPartyBalanceSnapshots } from './backfill-party-balance-snapshots.js';

const events = () => new InProcessEventDispatcher({ store: new InMemoryEventStore() });

const ctx = (): ExecutionContext => ({
  organizationId: 'org-1',
  stationId: 'st-1',
  businessDayId: 'bd-1',
  actorId: 'u',
  correlationId: null,
  clock: new FixedClock(new Date('2026-03-15T20:00:00.000Z')),
  ids: new SequentialIdGenerator('party-snapshot'),
});

class SnapshotRepo implements PartyBalanceSnapshotRepository {
  readonly rows: PartyBalanceSnapshot[] = [];
  async findByStationDate(org: string, station: string, date: string) {
    return (
      this.rows.find(
        (r) => r.organizationId === org && r.stationId === station && r.businessDate === date,
      ) ?? null
    );
  }
  async save(row: PartyBalanceSnapshot) {
    this.rows.push(row);
  }
}

const reader: PartyBalanceSnapshotReader = {
  readAtDate: async () => ({
    totalDebtors: 1250,
    totalPayables: 800,
    perParty: {
      debtors: { 'customer-1': 1250 },
      payables: { 'supplier-1': 800 },
    },
  }),
};

describe('Party balance snapshots', () => {
  it('writes debtors and payables with their per-party balances', async () => {
    const snapshots = new SnapshotRepo();
    const result = await new WritePartyBalanceSnapshot({
      snapshots,
      reader,
      events: events(),
    }).execute({ stationId: 'st-1', businessDate: '2026-03-15' }, ctx());

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toMatchObject({
      organizationId: 'org-1',
      stationId: 'st-1',
      businessDate: '2026-03-15',
      totalDebtors: 1250,
      totalPayables: 800,
      perParty: {
        debtors: { 'customer-1': 1250 },
        payables: { 'supplier-1': 800 },
      },
    });
  });

  it('is immutable and returns the existing snapshot without reading again', async () => {
    const snapshots = new SnapshotRepo();
    let reads = 0;
    const countingReader: PartyBalanceSnapshotReader = {
      readAtDate: async () => {
        reads += 1;
        return {
          totalDebtors: 1250,
          totalPayables: 800,
          perParty: { debtors: { 'customer-1': 1250 }, payables: { 'supplier-1': 800 } },
        };
      },
    };
    const deps = { snapshots, reader: countingReader, events: events() };
    await new WritePartyBalanceSnapshot(deps).execute(
      { stationId: 'st-1', businessDate: '2026-03-15' },
      ctx(),
    );
    const again = await new WritePartyBalanceSnapshot(deps).execute(
      { stationId: 'st-1', businessDate: '2026-03-15' },
      ctx(),
    );

    expect(reads).toBe(1);
    expect(again.success).toBe(true);
    if (again.success) expect(again.data.totalDebtors).toBe(1250);
  });

  it('rejects future backfill dates', async () => {
    const result = await new BackfillPartyBalanceSnapshots({
      snapshots: new SnapshotRepo(),
      reader,
      events: events(),
    }).execute({ stationId: 'st-1', businessDates: ['2026-03-16'] }, ctx());
    expect(result.success).toBe(false);
  });

  it('backfills only missing past dates and de-duplicates dates', async () => {
    const snapshots = new SnapshotRepo();
    const result = await new BackfillPartyBalanceSnapshots({
      snapshots,
      reader,
      events: events(),
    }).execute(
      {
        stationId: 'st-1',
        businessDates: ['2026-03-14', '2026-03-12', '2026-03-14'],
      },
      ctx(),
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.map((row) => row.businessDate)).toEqual(['2026-03-12', '2026-03-14']);
  });
});
