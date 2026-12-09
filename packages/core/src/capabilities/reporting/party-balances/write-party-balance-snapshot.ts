import {
  err,
  invariantViolation,
  ok,
  type ExecutionContext,
  type EventPublisher,
  type Result,
  type UseCase,
} from '../../../kernel/index.js';
import { resolveBusinessDate } from '@pump/shared';
import { BusinessEvents, eventFromContext } from '../../../kernel/index.js';
import type {
  PartyBalanceSnapshot,
  PartyBalanceSnapshotReader,
  PartyBalanceSnapshotRepository,
} from './ports.js';

export interface WritePartyBalanceSnapshotCommand {
  stationId: string;
  businessDate: string;
}

export interface WritePartyBalanceSnapshotDeps {
  snapshots: PartyBalanceSnapshotRepository;
  reader: PartyBalanceSnapshotReader;
  events?: EventPublisher;
}

/** Immutable daily party balances. Re-running a date returns the existing snapshot. */
export class WritePartyBalanceSnapshot implements UseCase<
  WritePartyBalanceSnapshotCommand,
  PartyBalanceSnapshot
> {
  constructor(private readonly deps: WritePartyBalanceSnapshotDeps) {}

  async execute(
    input: WritePartyBalanceSnapshotCommand,
    ctx: ExecutionContext,
  ): Promise<Result<PartyBalanceSnapshot>> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.businessDate)) {
      return err(invariantViolation('Invalid Business Date', { businessDate: input.businessDate }));
    }
    const today = resolveBusinessDate({
      now: ctx.clock.now(),
      timeZone: ctx.timeZone,
      dayStartsAt: ctx.businessDayStartsAt,
    });
    if (input.businessDate > today) {
      return err(invariantViolation('Future Business Date', { businessDate: input.businessDate }));
    }
    const existing = await this.deps.snapshots.findByStationDate(
      ctx.organizationId,
      input.stationId,
      input.businessDate,
    );
    if (existing) return ok(existing);

    const source = await this.deps.reader.readAtDate(
      ctx.organizationId,
      input.stationId,
      input.businessDate,
    );
    const snapshot: PartyBalanceSnapshot = {
      id: ctx.ids.newId(),
      organizationId: ctx.organizationId,
      stationId: input.stationId,
      businessDate: input.businessDate,
      totalDebtors: source.totalDebtors,
      totalPayables: source.totalPayables,
      perParty: source.perParty,
      generatedAt: ctx.clock.now().toISOString(),
    };
    try {
      await this.deps.snapshots.save(snapshot);
      const persisted = await this.deps.snapshots.findByStationDate(
        ctx.organizationId,
        input.stationId,
        input.businessDate,
      );
      const winner = persisted ?? snapshot;
      if (this.deps.events) {
        await this.deps.events.publish([
          eventFromContext(ctx, {
            eventType: BusinessEvents.PARTY_BALANCE_SNAPSHOT_WRITTEN,
            aggregateType: 'PartyBalanceSnapshot',
            aggregateId: winner.id,
            payload: {
              businessDate: winner.businessDate,
              totalDebtors: winner.totalDebtors,
              totalPayables: winner.totalPayables,
            },
          }),
        ]);
      }
      return ok(winner);
    } catch {
      return err(
        invariantViolation('Party balance snapshot could not be persisted', {
          businessDate: input.businessDate,
        }),
      );
    }
  }
}
