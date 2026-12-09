import { z } from 'zod';
import {
  err,
  invariantViolation,
  ok,
  type ExecutionContext,
  type EventPublisher,
  type Result,
  type UseCase,
} from '../../../kernel/index.js';
import { isValidBusinessDate, resolveBusinessDate } from '@pump/shared';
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
  events: EventPublisher;
}

const commandSchema = z.object({
  stationId: z.string().min(1, 'stationId is required'),
  businessDate: z.string().refine(isValidBusinessDate, 'Invalid Business Date'),
});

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
    const parsed = commandSchema.safeParse(input);
    if (!parsed.success) {
      return err(
        invariantViolation('Invalid Party Balance Snapshot command', {
          issues: parsed.error.flatten(),
        }),
      );
    }
    const command = parsed.data;
    const today = resolveBusinessDate({
      now: ctx.clock.now(),
      timeZone: ctx.timeZone,
      dayStartsAt: ctx.businessDayStartsAt,
    });
    if (command.businessDate >= today) {
      return err(
        invariantViolation('Only past Business Dates may be backfilled', {
          businessDate: command.businessDate,
          today,
        }),
      );
    }
    const existing = await this.deps.snapshots.findByStationDate(
      ctx.organizationId,
      command.stationId,
      command.businessDate,
    );
    if (existing) return ok(existing);

    const source = await this.deps.reader.readAtDate(
      ctx.organizationId,
      command.stationId,
      command.businessDate,
    );
    const snapshot: PartyBalanceSnapshot = {
      id: ctx.ids.newId(),
      organizationId: ctx.organizationId,
      stationId: command.stationId,
      businessDate: command.businessDate,
      totalDebtors: source.totalDebtors,
      totalPayables: source.totalPayables,
      perParty: source.perParty,
      generatedAt: ctx.clock.now().toISOString(),
    };
    try {
      await this.deps.snapshots.save(snapshot);
    } catch {
      return err(
        invariantViolation('Party balance snapshot could not be persisted', {
          businessDate: command.businessDate,
        }),
      );
    }

    const persisted = await this.deps.snapshots.findByStationDate(
      ctx.organizationId,
      command.stationId,
      command.businessDate,
    );
    const winner = persisted ?? snapshot;
    const raced = persisted && persisted.id !== snapshot.id;
    if (!raced) {
      try {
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
      } catch {
        return err(
          invariantViolation('Party balance snapshot event could not be published', {
            snapshotId: winner.id,
          }),
        );
      }
    }
    return ok(winner);
  }
}
