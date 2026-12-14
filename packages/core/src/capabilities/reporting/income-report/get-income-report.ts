import { z } from 'zod';
import {
  HEAD_NATURES,
  formatCalendarRange,
  isValidBusinessDate,
  type IncomeReport,
  type IncomeReportQuery,
} from '@pump/shared';
import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeIncomeReport } from './compose.js';
import type { IncomeReportReader } from './ports.js';

const optionalUuid = z
  .string()
  .uuid()
  .optional()
  .or(z.literal('').transform(() => undefined));

const optionalHeadType = z
  .enum(HEAD_NATURES)
  .optional()
  .or(z.literal('').transform(() => undefined));

const schema = z.object({
  stationId: z.string().uuid('stationId must be a valid UUID'),
  from: z.string().refine(isValidBusinessDate, 'from must be a valid YYYY-MM-DD date'),
  to: z.string().refine(isValidBusinessDate, 'to must be a valid YYYY-MM-DD date'),
  headId: optionalUuid,
  type: optionalHeadType,
  fundingAccountId: optionalUuid,
});

/** R13 Income Report (#748): filtered Income by head, type, Funding Account, period, with subtotals and totals. */
export class GetIncomeReport implements UseCase<IncomeReportQuery, IncomeReport> {
  constructor(private readonly deps: { reader: IncomeReportReader }) {}

  async execute(input: IncomeReportQuery, ctx: ExecutionContext): Promise<Result<IncomeReport>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError('Invalid Income Report query', { issues: parsed.error.flatten() }),
      );
    }

    const query = parsed.data;
    if (query.from > query.to) {
      return err(validationError('from date must not be after to date'));
    }

    const source = await this.deps.reader.read({
      organizationId: ctx.organizationId,
      stationId: query.stationId,
      from: query.from,
      to: query.to,
    });

    return ok(
      composeIncomeReport(source, query, ctx.clock.now().toISOString(), {
        period: formatCalendarRange(query.from, query.to),
      }),
    );
  }
}
