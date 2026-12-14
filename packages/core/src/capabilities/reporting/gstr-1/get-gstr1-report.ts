import { z } from 'zod';
import { formatCalendarRange, isValidBusinessDate } from '@pump/shared';
import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import type { Gstr1Report } from '@pump/shared';
import { composeGstr1Report } from './compose.js';
import type { Gstr1Reader } from './ports.js';

const schema = z.object({
  stationId: z.string().uuid('stationId must be a valid UUID'),
  from: z.string().refine(isValidBusinessDate, 'from must be a valid YYYY-MM-DD date'),
  to: z.string().refine(isValidBusinessDate, 'to must be a valid YYYY-MM-DD date'),
});

/** R14 GSTR-1 first version (#751): outward GST sales; fuel excluded. */
export class GetGstr1Report implements UseCase<z.infer<typeof schema>, Gstr1Report> {
  constructor(private readonly deps: { reader: Gstr1Reader }) {}

  async execute(
    input: z.infer<typeof schema>,
    ctx: ExecutionContext,
  ): Promise<Result<Gstr1Report>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return err(validationError('Invalid GSTR-1 query', { issues: parsed.error.flatten() }));
    }
    const query = parsed.data;
    if (query.from > query.to) return err(validationError('from date must not be after to date'));

    const source = await this.deps.reader.read({
      organizationId: ctx.organizationId,
      stationId: query.stationId,
      from: query.from,
      to: query.to,
    });

    return ok(
      composeGstr1Report(
        source,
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
