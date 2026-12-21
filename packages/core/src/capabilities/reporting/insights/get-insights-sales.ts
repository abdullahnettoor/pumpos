import type { InsightsSales } from '@pump/shared';
import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeInsightsSales } from './compose.js';
import {
  salesInsightsQuerySchema,
  toInsightsRangeQuery,
  type InsightsQueryCommand,
} from './query.js';
import type { InsightsSalesReader } from './ports.js';

export interface GetInsightsSalesDeps {
  reader: InsightsSalesReader;
}

/**
 * One Station's Insights sales block: trend, product/category breakdown,
 * day-of-week averages and Shift performance over either the last 7 / 14 / 30 /
 * 90 closed Business Days or an explicit `from`/`to` window with optional
 * comparison period, filters and draft inclusion.
 *
 * Read-only: derives no state and emits no Business Event. Only sealed data
 * (closed-day DSSR snapshots and their Shift Summaries) contributes by default;
 * open/draft days are included only when `includeDrafts` is true and marked.
 */
export class GetInsightsSales implements UseCase<InsightsQueryCommand, InsightsSales> {
  constructor(private readonly deps: GetInsightsSalesDeps) {}

  async execute(
    input: InsightsQueryCommand,
    ctx: ExecutionContext,
  ): Promise<Result<InsightsSales>> {
    const p = salesInsightsQuerySchema.safeParse(input);
    if (!p.success) {
      return err(validationError('Invalid GetInsightsSales query', { issues: p.error.flatten() }));
    }
    // Station access is the route's to enforce (it authorizes the requested
    // station before building the context); the use case reads under the
    // caller's organization and the station it was asked for.

    const source = await this.deps.reader.read(
      toInsightsRangeQuery(ctx.organizationId, p.data, { withFilters: true }),
    );
    return ok(composeInsightsSales(source));
  }
}
