import { z } from 'zod';
import {
  LEDGER_TYPES,
  LEDGER_TYPE_LABELS,
  formatCalendarRange,
  isUuid,
  isValidBusinessDate,
  type LedgerReportData,
  type LedgerReportQuery,
} from '@pump/shared';
import { err, forbiddenError, notFoundError, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeLedgerSection } from './compose.js';
import type { LedgerReportReader } from './ports.js';

export type GetLedgerReportCommand = LedgerReportQuery;

const schema = z.object({
  stationId: z.string().refine(isUuid, 'stationId must be a valid UUID'),
  ledgerType: z.enum(LEDGER_TYPES),
  ledgerId: z.string().refine(isUuid, 'ledgerId must be a valid UUID'),
  from: z.string().refine(isValidBusinessDate, 'from must be a valid YYYY-MM-DD date'),
  to: z.string().refine(isValidBusinessDate, 'to must be a valid YYYY-MM-DD date'),
});

/** R11 Ledger Report: any one ledger, period opening, running balance and closing. */
export class GetLedgerReport implements UseCase<GetLedgerReportCommand, LedgerReportData> {
  constructor(private readonly reader: LedgerReportReader) {}

  async execute(
    input: GetLedgerReportCommand,
    ctx: ExecutionContext,
  ): Promise<Result<LedgerReportData>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError('Invalid Ledger Report query', { issues: parsed.error.flatten() }),
      );
    }
    const query = parsed.data;
    if (query.from > query.to) return err(validationError('from date must not be after to date'));
    if (ctx.stationId && ctx.stationId !== query.stationId)
      return err(forbiddenError('No access to this station'));

    const source = await this.reader.read({ organizationId: ctx.organizationId, ...query });
    if (!source) return err(notFoundError('Ledger', query.ledgerId));

    const ledger = composeLedgerSection(
      {
        ...source,
        period: formatCalendarRange(query.from, query.to),
      },
      query.from,
    );

    return ok({
      stationId: query.stationId,
      from: query.from,
      to: query.to,
      generatedAt: ctx.clock.now().toISOString(),
      filters: {
        ledgerType: LEDGER_TYPE_LABELS[query.ledgerType],
        ledger: ledger.name,
        period: ledger.period,
      },
      ledgers: [ledger],
    });
  }
}
