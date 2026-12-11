import { z } from 'zod';
import type { ShiftCashVarianceReport } from '@pump/shared';
import { err, forbiddenError, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeShiftCashVarianceReport } from './compose.js';
import type { ShiftCashVarianceReader } from './ports.js';

export interface GetShiftCashVarianceCommand {
  stationId: string;
  from: string;
  to: string;
  shiftId?: string;
  attendantId?: string;
  duId?: string;
  varianceOnly?: boolean;
}

const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected a YYYY-MM-DD Business Date');

const schema = z
  .object({
    stationId: z.string().min(1, 'stationId is required'),
    from: businessDate,
    to: businessDate,
    shiftId: z.string().uuid().optional(),
    attendantId: z.string().uuid().optional(),
    duId: z.string().uuid().optional(),
    varianceOnly: z.boolean().optional(),
  })
  .refine((v) => v.from <= v.to, { message: '`from` must not be after `to`', path: ['from'] });

export interface GetShiftCashVarianceDeps {
  reader: ShiftCashVarianceReader;
}

/**
 * Compose one Station's Shift Cash Variance Report (R06) for a Business-Date range.
 *
 * Read-only: reads immutable shift summary snapshots and shift denomination counts.
 */
export class GetShiftCashVariance implements UseCase<
  GetShiftCashVarianceCommand,
  ShiftCashVarianceReport
> {
  constructor(private readonly deps: GetShiftCashVarianceDeps) {}

  async execute(
    input: GetShiftCashVarianceCommand,
    ctx: ExecutionContext,
  ): Promise<Result<ShiftCashVarianceReport>> {
    const p = schema.safeParse(input);
    if (!p.success) {
      return err(
        validationError('Invalid GetShiftCashVariance query', { issues: p.error.flatten() }),
      );
    }
    if (ctx.stationId && ctx.stationId !== p.data.stationId) {
      return err(forbiddenError('No access to this station'));
    }

    const rows = await this.deps.reader.read({
      organizationId: ctx.organizationId,
      stationId: p.data.stationId,
      from: p.data.from,
      to: p.data.to,
      shiftId: p.data.shiftId,
    });

    return ok(
      composeShiftCashVarianceReport(
        rows,
        {
          stationId: p.data.stationId,
          from: p.data.from,
          to: p.data.to,
          generatedAt: ctx.clock.now().toISOString(),
        },
        {
          shiftId: p.data.shiftId,
          attendantId: p.data.attendantId,
          duId: p.data.duId,
          varianceOnly: p.data.varianceOnly,
        },
      ),
    );
  }
}
