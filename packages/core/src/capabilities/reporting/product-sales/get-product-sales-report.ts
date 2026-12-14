import { z } from 'zod';
import {
  businessDateDiffDays,
  isValidBusinessDate,
  shiftBusinessDate,
  type ProductSalesQuery,
  type ProductSalesReport,
} from '@pump/shared';
import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeProductSalesReport } from './compose.js';
import type { ProductSalesReportReader } from './ports.js';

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
  shiftId: optionalUuid,
  nozzleId: optionalUuid,
  attendantId: optionalUuid,
});

/**
 * Product-wise Sales report (R01, #735).
 *
 * Read-only: composes fuel sales from Nozzle Readings in closed Shift
 * Summaries (marking open Business Days as a preview) and product sales from
 * `sale_items`, keeping fuel VAT separate from product GST, plus the equal
 * preceding span for KPI comparisons.
 */
export class GetProductSalesReport implements UseCase<ProductSalesQuery, ProductSalesReport> {
  constructor(private readonly deps: { reader: ProductSalesReportReader }) {}

  async execute(
    input: ProductSalesQuery,
    ctx: ExecutionContext,
  ): Promise<Result<ProductSalesReport>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError('Invalid Product-wise Sales query', {
          issues: parsed.error.flatten(),
        }),
      );
    }

    const { from, to, stationId, category, productId, shiftId, nozzleId, attendantId } =
      parsed.data;
    if (from > to) {
      return err(validationError('from date must not be after to date'));
    }

    const spanDays = businessDateDiffDays(from, to) + 1;
    const previousTo = shiftBusinessDate(from, -1);
    const previousFrom = shiftBusinessDate(from, -spanDays);

    const query = {
      organizationId: ctx.organizationId,
      stationId,
      from,
      to,
      previousFrom,
      previousTo,
      category,
      productId,
      shiftId,
      nozzleId,
      attendantId,
    };

    const source = await this.deps.reader.read(query);
    return ok(composeProductSalesReport(source, query, ctx.clock.now().toISOString()));
  }
}
