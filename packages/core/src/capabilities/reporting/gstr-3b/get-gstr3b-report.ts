import { z } from 'zod';
import { formatCalendarRange, isValidBusinessDate } from '@pump/shared';
import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import type { Gstr3bReport } from '@pump/shared';
import { composeGstr3bReport } from './compose.js';
import type { Gstr3bReader } from './ports.js';

const schema = z.object({
  stationId: z.string().uuid('stationId must be a valid UUID'),
  from: z.string().refine(isValidBusinessDate, 'from must be a valid YYYY-MM-DD date'),
  to: z.string().refine(isValidBusinessDate, 'to must be a valid YYYY-MM-DD date'),
});

/** R15 GSTR-3B first version (#752): outward GST, product-purchase ITC, payment per head. */
export class GetGstr3bReport implements UseCase<z.infer<typeof schema>, Gstr3bReport> {
  constructor(private readonly deps: { reader: Gstr3bReader }) {}

  async execute(
    input: z.infer<typeof schema>,
    ctx: ExecutionContext,
  ): Promise<Result<Gstr3bReport>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return err(validationError('Invalid GSTR-3B query', { issues: parsed.error.flatten() }));
    }
    const query = parsed.data;
    if (query.from > query.to) return err(validationError('from date must not be after to date'));

    const readQuery = {
      organizationId: ctx.organizationId,
      stationId: query.stationId,
      from: query.from,
      to: query.to,
    };
    const source = await this.deps.reader.read(readQuery);

    return ok(
      composeGstr3bReport(
        source.gstr1,
        source.itcSources,
        {
          stationId: query.stationId,
          from: query.from,
          to: query.to,
          period: formatCalendarRange(query.from, query.to),
        },
        ctx.clock.now().toISOString(),
      ),
    );
  }
}
