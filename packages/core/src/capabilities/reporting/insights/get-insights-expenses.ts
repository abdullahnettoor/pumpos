import type { InsightsExpenses } from '@pump/shared';
import { err, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composeInsightsExpenses } from './compose.js';
import type { InsightsExpensesReader } from './ports.js';
import { insightsQuerySchema, toInsightsRangeQuery, type InsightsQueryCommand } from './query.js';

export interface GetInsightsExpensesDeps {
  reader: InsightsExpensesReader;
}

/**
 * Expenses Insights block: non-voided expenses grouped by category over Entry
 * Date, paired with expense ratio (`expenses / sales * 100`) against closed
 * Business Day sales.
 */
export class GetInsightsExpenses implements UseCase<InsightsQueryCommand, InsightsExpenses> {
  constructor(private readonly deps: GetInsightsExpensesDeps) {}

  async execute(
    input: InsightsQueryCommand,
    ctx: ExecutionContext,
  ): Promise<Result<InsightsExpenses>> {
    const p = insightsQuerySchema.safeParse(input);
    if (!p.success) {
      return err(
        validationError('Invalid GetInsightsExpenses query', { issues: p.error.flatten() }),
      );
    }
    const source = await this.deps.reader.read(toInsightsRangeQuery(ctx.organizationId, p.data));
    return ok(composeInsightsExpenses(source));
  }
}
