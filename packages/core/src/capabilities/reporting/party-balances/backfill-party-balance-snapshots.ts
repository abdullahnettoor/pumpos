import { z } from 'zod';
import {
  err,
  ok,
  validationError,
  type ExecutionContext,
  type Result,
  type UseCase,
} from '../../../kernel/index.js';
import { resolveBusinessDate } from '@pump/shared';
import type { PartyBalanceSnapshot } from './ports.js';
import type { WritePartyBalanceSnapshotDeps } from './write-party-balance-snapshot.js';
import { WritePartyBalanceSnapshot } from './write-party-balance-snapshot.js';

const commandSchema = z.object({
  stationId: z.string().min(1, 'stationId is required'),
  businessDates: z.array(z.string().min(1)).min(1),
});

export interface BackfillPartyBalanceSnapshotsCommand {
  stationId: string;
  businessDates: string[];
}

/** Lazily creates only the missing snapshots for past dates. Existing snapshots stay immutable. */
export class BackfillPartyBalanceSnapshots implements UseCase<
  BackfillPartyBalanceSnapshotsCommand,
  PartyBalanceSnapshot[]
> {
  constructor(private readonly deps: WritePartyBalanceSnapshotDeps) {}

  async execute(
    input: BackfillPartyBalanceSnapshotsCommand,
    ctx: ExecutionContext,
  ): Promise<Result<PartyBalanceSnapshot[]>> {
    const parsed = commandSchema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError('Invalid Party Balance Snapshot backfill command', {
          issues: parsed.error.flatten(),
        }),
      );
    }
    const command = parsed.data;
    const writer = new WritePartyBalanceSnapshot(this.deps);
    const snapshots: PartyBalanceSnapshot[] = [];
    const today = resolveBusinessDate({
      now: ctx.clock.now(),
      timeZone: ctx.timeZone,
      dayStartsAt: ctx.businessDayStartsAt,
    });
    for (const businessDate of [...new Set(command.businessDates)].sort()) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate) || businessDate >= today) {
        return err(
          validationError('Party balance snapshots can be backfilled only for past dates'),
        );
      }
      const existing = await this.deps.snapshots.findByStationDate(
        ctx.organizationId,
        command.stationId,
        businessDate,
      );
      if (existing) continue;
      const result = await writer.execute({ stationId: command.stationId, businessDate }, ctx);
      if (!result.success) return result;
      snapshots.push(result.data);
    }
    return ok(snapshots);
  }
}
