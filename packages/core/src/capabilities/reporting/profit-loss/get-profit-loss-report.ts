import { z } from 'zod';
import {
  isUuid,
  isValidBusinessDate,
  type ProfitLossStatementQuery,
  type ProfitLossStatementReport,
} from '@pump/shared';
import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeProfitLossStatement, resolvePreviousPeriod } from './compose-statement.js';
import type { ProfitLossStatementReader } from './ports.js';

const querySchema = z.object({
  stationId: z.string().refine(isUuid, 'stationId must be a valid UUID'),
  from: z.string().refine(isValidBusinessDate, 'from must be a valid YYYY-MM-DD date'),
  to: z.string().refine(isValidBusinessDate, 'to must be a valid YYYY-MM-DD date'),
});

/**
 * R16 Profit & Loss statement report (#749).
 *
 * Read-only: composes Trading (revenue, cost of sales, gross profit) from
 * sealed DSSR snapshots + open-day live previews, and Other Income (net of GST)
 * + Direct / Indirect expenses from Office Records by Entry Date, compared
 * against the immediately preceding period.
 */
export class GetProfitLossReport implements UseCase<
  ProfitLossStatementQuery,
  ProfitLossStatementReport
> {
  constructor(private readonly deps: { reader: ProfitLossStatementReader }) {}

  async execute(
    input: ProfitLossStatementQuery,
    ctx: ExecutionContext,
  ): Promise<Result<ProfitLossStatementReport>> {
    const parsed = querySchema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError('Invalid Profit & Loss query', {
          issues: parsed.error.flatten(),
        }),
      );
    }

    const { stationId, from, to } = parsed.data;
    if (from > to) {
      return err(validationError('from date must not be after to date'));
    }

    const { previousFrom, previousTo } = resolvePreviousPeriod(from, to);
    const readQuery = {
      organizationId: ctx.organizationId,
      stationId,
      from,
      to,
      previousFrom,
      previousTo,
    };

    const source = await this.deps.reader.read(readQuery);
    return ok(composeProfitLossStatement(source, readQuery, ctx.clock.now().toISOString()));
  }
}
