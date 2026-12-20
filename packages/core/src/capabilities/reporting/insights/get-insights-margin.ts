import type { InsightsMargin } from '@pump/shared';
import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeInsightsMargin } from './compose.js';
import type { InsightsMarginReader } from './ports.js';
import { insightsQuerySchema, toInsightsRangeQuery, type InsightsQueryCommand } from './query.js';

export interface GetInsightsMarginDeps {
  reader: InsightsMarginReader;
}

/**
 * Owner-only gross margin Insights block: revenue, COGS, gross margin, margin %
 * and per-product breakdown read from sealed DSSR `pnl.byProduct` snapshots.
 * Caller route gates on `finance.viewMargin`.
 */
export class GetInsightsMargin implements UseCase<InsightsQueryCommand, InsightsMargin> {
  constructor(private readonly deps: GetInsightsMarginDeps) {}

  async execute(
    input: InsightsQueryCommand,
    ctx: ExecutionContext,
  ): Promise<Result<InsightsMargin>> {
    const p = insightsQuerySchema.safeParse(input);
    if (!p.success) {
      return err(validationError('Invalid GetInsightsMargin query', { issues: p.error.flatten() }));
    }
    const source = await this.deps.reader.read(toInsightsRangeQuery(ctx.organizationId, p.data));
    return ok(composeInsightsMargin(source));
  }
}
