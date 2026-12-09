import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { isValidBusinessDate, resolveEntryDate, type CreditorsAgeingReport } from '@pump/shared';
import { composeCreditorsAgeing } from './compose.js';
import type { CreditorsAgeingReader } from './ports.js';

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
    if (!input.stationId) return err(validationError('Creditors ageing requires a Station'));
    const asOf = input.asOf ?? resolveEntryDate({ timeZone: ctx.timeZone, now: ctx.clock.now() });
    if (!isValidBusinessDate(asOf)) return err(validationError('Invalid as-of date'));
    const source = await this.reader.read({
      organizationId: ctx.organizationId,
      stationId: input.stationId,
      asOf,
      supplierId: input.supplierId,
      bucket: input.bucket,
    });
    return ok(composeCreditorsAgeing(source.rows, asOf));
  }
}
