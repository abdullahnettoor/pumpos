import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { z } from 'zod';
import { isValidBusinessDate, resolveEntryDate, type DebtorsAgeingReport } from '@pump/shared';
import { composeDebtorsAgeing } from './compose.js';
import type { DebtorsAgeingReader } from './ports.js';

const commandSchema = z.object({
  stationId: z.string().min(1),
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  customerId: z.string().guid().optional(),
  customerType: z.enum(['Regular', 'Credit', 'Fleet']).optional(),
  bucket: z.enum(['0-30', '31-60', '61-90', '90+']).optional(),
  overLimit: z.boolean().optional(),
});

export interface GetDebtorsAgeingCommand {
  stationId: string;
  asOf?: string;
  customerId?: string;
  customerType?: 'Regular' | 'Credit' | 'Fleet';
  bucket?: '0-30' | '31-60' | '61-90' | '90+';
  overLimit?: boolean;
}

export class GetDebtorsAgeing implements UseCase<GetDebtorsAgeingCommand, DebtorsAgeingReport> {
  constructor(private readonly reader: DebtorsAgeingReader) {}
  async execute(
    input: GetDebtorsAgeingCommand,
    ctx: ExecutionContext,
  ): Promise<Result<DebtorsAgeingReport>> {
    const parsed = commandSchema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError('Invalid debtors ageing command', { issues: parsed.error.flatten() }),
      );
    }
    const data = parsed.data;
    if (!data.stationId) return err(validationError('Debtors ageing requires a Station'));
    const asOf = data.asOf ?? resolveEntryDate({ timeZone: ctx.timeZone, now: ctx.clock.now() });
    if (!isValidBusinessDate(asOf)) return err(validationError('Invalid as-of date'));
    const source = await this.reader.read({
      organizationId: ctx.organizationId,
      stationId: data.stationId,
      asOf,
      customerId: data.customerId,
      customerType: data.customerType,
      bucket: data.bucket,
      overLimit: data.overLimit,
    });
    return ok(
      composeDebtorsAgeing(source.rows, asOf, {
        customerId: data.customerId,
        customerType: data.customerType,
        bucket: data.bucket,
        overLimit: data.overLimit,
      }),
    );
  }
}
