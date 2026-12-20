import { z } from 'zod';
import {
  businessDateDiffDays,
  INSIGHTS_MAX_RANGE_DAYS,
  isValidBusinessDate,
  PRODUCT_CATEGORY_LABEL,
  resolveInsightsComparisonRange,
  type InsightsRangeDays,
  type ProductType,
  type SalesInsightsDays,
} from '@pump/shared';
import type { InsightsRangeQuery } from './ports.js';

/**
 * What every Insights read accepts: a Station plus EITHER a preset `days`
 * window (7 | 30 | 90; sales also 14) OR an explicit `from`/`to` range (with
 * optional `compareFrom`/`compareTo`, `includeDrafts`, and product/category
 * filters on sales).
 */
export interface InsightsQueryCommand {
  stationId: string;
  /** Range length in Business Days: 7, 30 or 90 (sales also 14). Omit when passing `from`/`to`. */
  days?: number;
  /** Inclusive start Business Date (`YYYY-MM-DD`). Must be paired with `to`. */
  from?: string;
  /** Inclusive end Business Date (`YYYY-MM-DD`). Must be paired with `from`. */
  to?: string;
  /** Optional custom comparison start (`YYYY-MM-DD`). Must be paired with `compareTo`. */
  compareFrom?: string;
  /** Optional custom comparison end (`YYYY-MM-DD`). Must be paired with `compareFrom`. */
  compareTo?: string;
  /** Include open/draft Business Days that have DSSR snapshots. Defaults to false. */
  includeDrafts?: boolean;
  /** Optional product filter (sales block). */
  productId?: string;
  /** Optional product category filter (`productType`, sales block). */
  category?: string;
}

const PRODUCT_TYPES = new Set(Object.keys(PRODUCT_CATEGORY_LABEL));

const rangeDays = z.union([z.literal(7), z.literal(30), z.literal(90)], {
  message: 'days must be one of 7, 30, 90',
}) satisfies z.ZodType<InsightsRangeDays>;

/** The sales block also serves the dashboard's 14-day trend. */
const salesRangeDays = z.union([z.literal(7), z.literal(14), z.literal(30), z.literal(90)], {
  message: 'days must be one of 7, 14, 30, 90',
}) satisfies z.ZodType<SalesInsightsDays>;

const businessDate = z.string().refine(isValidBusinessDate, 'Must be a valid YYYY-MM-DD date');

const categorySchema = z
  .string()
  .transform((v) => v.trim().toUpperCase())
  .refine((v) => PRODUCT_TYPES.has(v), 'category must be a known product type')
  .transform((v) => v as ProductType);

function buildInsightsQuerySchema<D extends SalesInsightsDays>(daysSchema: z.ZodType<D>) {
  return z
    .object({
      stationId: z.string().min(1, 'stationId is required'),
      days: daysSchema.optional(),
      from: businessDate.optional(),
      to: businessDate.optional(),
      compareFrom: businessDate.optional(),
      compareTo: businessDate.optional(),
      includeDrafts: z.boolean().optional(),
      productId: z.string().min(1).optional(),
      category: categorySchema.optional(),
    })
    .superRefine((data, ctx) => {
      const hasDays = data.days !== undefined;
      const hasFrom = data.from !== undefined;
      const hasTo = data.to !== undefined;
      const hasCompareFrom = data.compareFrom !== undefined;
      const hasCompareTo = data.compareTo !== undefined;

      if (hasDays && (hasFrom || hasTo)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Pass either days or from/to, not both',
        });
        return;
      }

      if (!hasDays && !hasFrom && !hasTo) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Either days or from/to is required',
        });
        return;
      }

      if (hasFrom !== hasTo) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Both from and to are required together',
        });
        return;
      }

      if (hasCompareFrom !== hasCompareTo) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Both compareFrom and compareTo are required together',
        });
        return;
      }

      if (hasFrom && hasTo) {
        if (data.from! > data.to!) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'from must be on or before to',
          });
        } else if (businessDateDiffDays(data.from!, data.to!) + 1 > INSIGHTS_MAX_RANGE_DAYS) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Date range cannot exceed ${INSIGHTS_MAX_RANGE_DAYS} days`,
          });
        }
      }

      if (hasCompareFrom && hasCompareTo) {
        if (hasDays) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'compareFrom/compareTo can only be used with from/to',
          });
        } else if (data.compareFrom! > data.compareTo!) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'compareFrom must be on or before compareTo',
          });
        } else if (
          businessDateDiffDays(data.compareFrom!, data.compareTo!) + 1 >
          INSIGHTS_MAX_RANGE_DAYS
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Comparison range cannot exceed ${INSIGHTS_MAX_RANGE_DAYS} days`,
          });
        }
      }
    });
}

export const insightsQuerySchema = buildInsightsQuerySchema(rangeDays);
export const salesInsightsQuerySchema = buildInsightsQuerySchema(salesRangeDays);

/** Build a clean reader query, resolving default `previous_period` bounds for `from`/`to` mode. */
export function toInsightsRangeQuery(
  organizationId: string,
  parsed: z.infer<typeof salesInsightsQuerySchema>,
  options: { withFilters?: boolean } = {},
): InsightsRangeQuery {
  const query: InsightsRangeQuery = {
    organizationId,
    stationId: parsed.stationId,
  };

  if (parsed.days !== undefined) {
    query.days = parsed.days;
  } else if (parsed.from && parsed.to) {
    query.from = parsed.from;
    query.to = parsed.to;
    const comparison =
      parsed.compareFrom && parsed.compareTo
        ? { from: parsed.compareFrom, to: parsed.compareTo }
        : resolveInsightsComparisonRange({ from: parsed.from, to: parsed.to }, 'previous_period');
    query.compareFrom = comparison.from;
    query.compareTo = comparison.to;
  }

  if (parsed.includeDrafts) {
    query.includeDrafts = true;
  }
  if (options.withFilters) {
    if (parsed.productId) query.productId = parsed.productId;
    if (parsed.category) query.category = parsed.category;
  }

  return query;
}
