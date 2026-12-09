import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { z } from 'zod';
import { isValidBusinessDate, resolveEntryDate, type CreditorsAgeingReport } from '@pump/shared';
import { composeCreditorsAgeing } from './compose.js';
import type { CreditorsAgeingReader } from './ports.js';

const commandSchema = z.object({
  stationId: z.string().min(1),
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  supplierId: z.string().guid().optional(),
  bucket: z.enum(['0-30', '31-60', '61-90', '90+']).optional(),
});

export interface GetCreditorsAgeingCommand {
  stationId: string;
  asOf?: string;
  supplierId?: string;
  bucket?: '0-30' | '31-60' | '61-90' | '90+';
}
export class GetCreditorsAgeing implements UseCase<
  GetCreditorsAgeingCommand,
  CreditorsAgeingReport
> {
  constructor(private readonly reader: CreditorsAgeingReader) {}
  async execute(
    input: GetCreditorsAgeingCommand,
    ctx: ExecutionContext,
  ): Promise<Result<CreditorsAgeingReport>> {
    const parsed = commandSchema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError('Invalid creditors ageing command', { issues: parsed.error.flatten() }),
      );
    }
    const data = parsed.data;
    if (!data.stationId) return err(validationError('Creditors ageing requires a Station'));
    const asOf = data.asOf ?? resolveEntryDate({ timeZone: ctx.timeZone, now: ctx.clock.now() });
    if (!isValidBusinessDate(asOf)) return err(validationError('Invalid as-of date'));
    const source = await this.reader.read({
      organizationId: ctx.organizationId,
      stationId: data.stationId,
      asOf,
      supplierId: data.supplierId,
      bucket: data.bucket,
    });
    return ok(
      composeCreditorsAgeing(source.rows, asOf, {
        supplierId: data.supplierId,
        bucket: data.bucket,
      }),
    );
  }
}
