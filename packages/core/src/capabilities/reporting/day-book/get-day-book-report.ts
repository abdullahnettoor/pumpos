import { z } from 'zod';
import { DAY_BOOK_VOUCHER_TYPES, isValidBusinessDate, type DayBookReport } from '@pump/shared';
import { err, forbiddenError, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeDayBookReport } from './compose.js';
import type { DayBookReader } from './ports.js';

export interface GetDayBookReportCommand {
  stationId: string;
  date: string;
  voucherType?: string;
  party?: string;
  accountId?: string;
  accountName?: string;
}

const schema = z.object({
  stationId: z.string().min(1),
  date: z.string().refine(isValidBusinessDate, 'Expected a real YYYY-MM-DD date'),
  voucherType: z.enum(DAY_BOOK_VOUCHER_TYPES).optional(),
  party: z.string().max(200).optional(),
  accountId: z.string().uuid().optional(),
  accountName: z.string().max(200).optional(),
});

export class GetDayBookReport implements UseCase<GetDayBookReportCommand, DayBookReport> {
  constructor(private readonly reader: DayBookReader) {}

  async execute(
    input: GetDayBookReportCommand,
    ctx: ExecutionContext,
  ): Promise<Result<DayBookReport>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success)
      return err(validationError('Invalid Day Book query', { issues: parsed.error.flatten() }));
    if (ctx.stationId && ctx.stationId !== parsed.data.stationId)
      return err(forbiddenError('No access to this station'));

    const source = await this.reader.read({
      organizationId: ctx.organizationId,
      stationId: parsed.data.stationId,
      date: parsed.data.date,
      timeZone: ctx.timeZone ?? 'Asia/Kolkata',
      accountId: parsed.data.accountId,
    });
    return ok(
      composeDayBookReport(
        source,
        {
          stationId: parsed.data.stationId,
          date: parsed.data.date,
          generatedAt: ctx.clock.now().toISOString(),
        },
        {
          voucherType: parsed.data.voucherType,
          party: parsed.data.party,
          accountId: parsed.data.accountId,
          accountName: parsed.data.accountName,
        },
      ),
    );
  }
}
