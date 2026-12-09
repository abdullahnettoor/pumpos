import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { isValidBusinessDate, resolveEntryDate, type DebtorsAgeingReport } from '@pump/shared';
import { composeDebtorsAgeing } from './compose.js';
import type { DebtorsAgeingReader } from './ports.js';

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
    if (!input.stationId) return err(validationError('Debtors ageing requires a Station'));
    const asOf = input.asOf ?? resolveEntryDate({ timeZone: ctx.timeZone, now: ctx.clock.now() });
    if (!isValidBusinessDate(asOf)) return err(validationError('Invalid as-of date'));
    const source = await this.reader.read({
      organizationId: ctx.organizationId,
      asOf,
      customerId: input.customerId,
      customerType: input.customerType,
      bucket: input.bucket,
      overLimit: input.overLimit,
    });
    return ok(composeDebtorsAgeing(source.rows, asOf));
  }
}
