import { z } from 'zod';
import {
  isValidBusinessDate,
  resolveBusinessDate,
  shiftBusinessDate,
  type DailyDebtorsPayablesReport,
} from '@pump/shared';
import {
  err,
  ok,
  validationError,
  type EventPublisher,
  type ExecutionContext,
  type Result,
  type UseCase,
} from '../../../kernel/index.js';
import { BackfillPartyBalanceSnapshots } from '../party-balances/backfill-party-balance-snapshots.js';
import type {
  PartyBalanceSnapshotReader,
  PartyBalanceSnapshotRepository,
} from '../party-balances/ports.js';
import {
  composeDailyDebtorsPayables,
  enumerateBusinessDates,
  type DailyBalancePointSource,
} from './compose.js';
import type { DailyDebtorsPayablesReader } from './ports.js';

const commandSchema = z.object({
  stationId: z.string().min(1),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  customerId: z.string().guid().optional(),
  supplierId: z.string().guid().optional(),
});

export interface GetDailyDebtorsPayablesCommand {
  stationId: string;
  from?: string;
  to?: string;
  customerId?: string;
  supplierId?: string;
}

export interface GetDailyDebtorsPayablesDeps {
  reader: DailyDebtorsPayablesReader;
  snapshots: PartyBalanceSnapshotRepository;
  snapshotReader: PartyBalanceSnapshotReader;
  events: EventPublisher;
}

export class GetDailyDebtorsPayables implements UseCase<
  GetDailyDebtorsPayablesCommand,
  DailyDebtorsPayablesReport
> {
  constructor(private readonly deps: GetDailyDebtorsPayablesDeps) {}

  async execute(
    input: GetDailyDebtorsPayablesCommand,
    ctx: ExecutionContext,
  ): Promise<Result<DailyDebtorsPayablesReport>> {
    const parsed = commandSchema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError('Invalid daily debtors & payables command', {
          issues: parsed.error.flatten(),
        }),
      );
    }
    const data = parsed.data;
    const today = resolveBusinessDate({
      now: ctx.clock.now(),
      timeZone: ctx.timeZone,
      dayStartsAt: ctx.businessDayStartsAt,
    });
    const to = data.to ?? today;
    const from = data.from ?? shiftBusinessDate(to, -13);

    if (!isValidBusinessDate(from) || !isValidBusinessDate(to)) {
      return err(validationError('Invalid date range'));
    }
    if (from > to) {
      return err(validationError('From date must be on or before to date'));
    }

    const yesterdayDate = shiftBusinessDate(to, -1);
    const rangeDates = enumerateBusinessDates(from, to);
    const snapshotQueryFrom = yesterdayDate < from ? yesterdayDate : from;
    const snapshotQueryTo = to >= yesterdayDate ? to : yesterdayDate;

    const [source, existingSnapshots] = await Promise.all([
      this.deps.reader.read({
        organizationId: ctx.organizationId,
        stationId: data.stationId,
        from,
        to,
        customerId: data.customerId,
        supplierId: data.supplierId,
      }),
      this.deps.reader.readSnapshots(
        ctx.organizationId,
        data.stationId,
        snapshotQueryFrom,
        snapshotQueryTo,
      ),
    ]);

    const snapshotsByDate = new Map<string, DailyBalancePointSource>(
      existingSnapshots.map((s) => [s.businessDate, s]),
    );

    const neededDates = [...new Set([yesterdayDate, ...rangeDates])].sort();
    const missingPastDates = neededDates.filter((d) => d < today && !snapshotsByDate.has(d));

    if (missingPastDates.length > 0) {
      const backfill = new BackfillPartyBalanceSnapshots({
        snapshots: this.deps.snapshots,
        reader: this.deps.snapshotReader,
        events: this.deps.events,
      });
      const backfilled = await backfill.execute(
        { stationId: data.stationId, businessDates: missingPastDates },
        ctx,
      );
      if (!backfilled.success) return backfilled;
      for (const snap of backfilled.data) {
        snapshotsByDate.set(snap.businessDate, snap);
      }
    }

    const openOrFutureDates = neededDates.filter((d) => d >= today && !snapshotsByDate.has(d));
    for (const date of openOrFutureDates) {
      const live = await this.deps.snapshotReader.readAtDate(
        ctx.organizationId,
        data.stationId,
        date,
      );
      snapshotsByDate.set(date, live);
    }

    return ok(
      composeDailyDebtorsPayables({
        from,
        to,
        source,
        snapshotsByDate,
        yesterdayDate,
        filters: { customerId: data.customerId, supplierId: data.supplierId },
      }),
    );
  }
}
