import { z } from 'zod';
import {
  isValidBusinessDate,
  type TankVariationQuery,
  type TankVariationReport,
} from '@pump/shared';
import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeTankVariationReport } from './compose.js';
import type { TankVariationReportReader } from './ports.js';

const optionalUuid = z
  .string()
  .uuid()
  .optional()
  .or(z.literal('').transform(() => undefined));

const schema = z.object({
  stationId: z.string().uuid('stationId must be a valid UUID'),
  from: z.string().refine(isValidBusinessDate, 'from must be a valid YYYY-MM-DD date'),
  to: z.string().refine(isValidBusinessDate, 'to must be a valid YYYY-MM-DD date'),
  tankId: optionalUuid,
  productId: optionalUuid,
});

/**
 * Fuel Tank Stock & Variation Register (R04, #736).
 *
 * Read-only: composes per-tank daily book stock movements (opening, receipts,
 * sales, adjustments) against recorded closing dips, per-product tolerance,
 * derived remarks, and fixed variance reasons.
 */
export class GetTankVariationReport implements UseCase<TankVariationQuery, TankVariationReport> {
  constructor(private readonly deps: { reader: TankVariationReportReader }) {}

  async execute(
    input: TankVariationQuery,
    ctx: ExecutionContext,
  ): Promise<Result<TankVariationReport>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError('Invalid Tank Variation query', {
          issues: parsed.error.flatten(),
        }),
      );
    }

    const { stationId, from, to, tankId, productId } = parsed.data;
    if (from > to) {
      return err(validationError('from date must not be after to date'));
    }

    const query = {
      organizationId: ctx.organizationId,
      stationId,
      from,
      to,
      tankId,
      productId,
    };

    const source = await this.deps.reader.read(query);
    return ok(composeTankVariationReport(source, query, ctx.clock.now().toISOString()));
  }
}
