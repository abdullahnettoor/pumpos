import { z } from 'zod';
import { isValidBusinessDate, type CashBookReport, type CashBookReportFilters } from '@pump/shared';
import { err, forbiddenError, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeCashBookReport } from './compose.js';
import type { CashBookReportReader } from './ports.js';

export interface GetCashBookReportCommand extends CashBookReportFilters {
  stationId: string;
  from: string;
  to: string;
}
const date = z.string().refine(isValidBusinessDate, 'Expected a real YYYY-MM-DD date');
const schema = z
  .object({
    stationId: z.string().min(1),
    from: date,
    to: date,
    accountId: z.string().uuid().optional(),
    entryType: z
      .enum([
        'Shift close',
        'Collection',
        'Expense',
        'Income',
        'Supplier payment',
        'Transfer',
        'Other',
      ])
      .optional(),
    voucherType: z.string().max(30).optional(),
  })
  .refine((v) => v.from <= v.to, { path: ['from'], message: '`from` must not be after `to`' });

export class GetCashBookReport implements UseCase<GetCashBookReportCommand, CashBookReport> {
  constructor(private readonly reader: CashBookReportReader) {}

  async execute(
    input: GetCashBookReportCommand,
    ctx: ExecutionContext,
  ): Promise<Result<CashBookReport>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success)
      return err(validationError('Invalid Cash Book query', { issues: parsed.error.flatten() }));
    if (ctx.stationId && ctx.stationId !== parsed.data.stationId)
      return err(forbiddenError('No access to this station'));
    const source = await this.reader.read({
      organizationId: ctx.organizationId,
      stationId: parsed.data.stationId,
      from: parsed.data.from,
      to: parsed.data.to,
    });
    return ok(
      composeCashBookReport(
        source,
        {
          stationId: parsed.data.stationId,
          from: parsed.data.from,
          to: parsed.data.to,
          generatedAt: ctx.clock.now().toISOString(),
        },
        {
          accountId: parsed.data.accountId,
          entryType: parsed.data.entryType,
          voucherType: parsed.data.voucherType,
        },
      ),
    );
  }
}
