import { z } from 'zod';
import { formatCalendarRange, isValidBusinessDate } from '@pump/shared';
import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeProductPurchasesReport, type ProductPurchasesReport } from './compose.js';
import type { ProductPurchasesReader } from './ports.js';

const optionalUuid = z
  .string()
  .uuid()
  .optional()
  .or(z.literal('').transform(() => undefined));
const schema = z.object({
  stationId: z.string().uuid('stationId must be a valid UUID'),
  from: z.string().refine(isValidBusinessDate, 'from must be a valid YYYY-MM-DD date'),
  to: z.string().refine(isValidBusinessDate, 'to must be a valid YYYY-MM-DD date'),
  supplierId: optionalUuid,
  productId: optionalUuid,
  category: z.string().optional(),
});

/** R02 Product-wise Purchases (#750): fuel VAT and product GST split. */
export class GetProductPurchasesReport implements UseCase<
  z.infer<typeof schema>,
  ProductPurchasesReport
> {
  constructor(private readonly deps: { reader: ProductPurchasesReader }) {}
  async execute(
    input: z.infer<typeof schema>,
    ctx: ExecutionContext,
  ): Promise<Result<ProductPurchasesReport>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success)
      return err(
        validationError('Invalid Product Purchases query', { issues: parsed.error.flatten() }),
      );
    const q = parsed.data;
    if (q.from > q.to) return err(validationError('from date must not be after to date'));
    const source = await this.deps.reader.read({
      organizationId: ctx.organizationId,
      stationId: q.stationId,
      from: q.from,
      to: q.to,
      supplierId: q.supplierId,
      productId: q.productId,
    });
    return ok(
      composeProductPurchasesReport(
        source,
        formatCalendarRange(q.from, q.to),
        q.supplierId ?? 'All',
        q.productId ?? 'All',
        q.category ?? 'All',
      ),
    );
  }
}
