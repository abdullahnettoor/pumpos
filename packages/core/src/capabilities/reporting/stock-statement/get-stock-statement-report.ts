import { z } from 'zod';
import {
  isValidBusinessDate,
  type StockStatementQuery,
  type StockStatementReport,
} from '@pump/shared';
import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeStockStatementReport } from './compose.js';
import type { StockStatementReportReader } from './ports.js';

const optionalUuid = z
  .string()
  .uuid()
  .optional()
  .or(z.literal('').transform(() => undefined));

const optionalText = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .optional()
  .or(z.literal('').transform(() => undefined));

const schema = z.object({
  stationId: z.string().uuid('stationId must be a valid UUID'),
  from: z.string().refine(isValidBusinessDate, 'from must be a valid YYYY-MM-DD date'),
  to: z.string().refine(isValidBusinessDate, 'to must be a valid YYYY-MM-DD date'),
  category: optionalText,
  productId: optionalUuid,
  lowStockOnly: z.boolean().optional(),
});

/**
 * Stock Statement (period) report (R03, #737).
 *
 * Read-only: composes per-product opening, receipts, sales, expected vs actual
 * closing, variance, auto-derived remark, variance reason, stock value,
 * category breakdown, items below reorder, and daily variation graph.
 */
export class GetStockStatementReport implements UseCase<StockStatementQuery, StockStatementReport> {
  constructor(private readonly deps: { reader: StockStatementReportReader }) {}

  async execute(
    input: StockStatementQuery,
    ctx: ExecutionContext,
  ): Promise<Result<StockStatementReport>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError('Invalid Stock Statement query', {
          issues: parsed.error.flatten(),
        }),
      );
    }

    const { stationId, from, to, category, productId, lowStockOnly } = parsed.data;
    if (from > to) {
      return err(validationError('from date must not be after to date'));
    }

    const query = {
      organizationId: ctx.organizationId,
      stationId,
      from,
      to,
      category,
      productId,
      lowStockOnly,
    };

    const source = await this.deps.reader.read(query);
    return ok(composeStockStatementReport(source, query, ctx.clock.now().toISOString()));
  }
}
