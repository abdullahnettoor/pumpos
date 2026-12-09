import { z } from 'zod';
import {
  resolveBusinessDate,
  resolveProductVarianceTolerance,
  type VarianceReason,
} from '@pump/shared';
import { err, notFoundError, ok, validationError } from '../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../kernel/index.js';

export interface DailyTankDipLatest {
  id: string;
  actualQuantity: number;
  expectedQuantity: number;
  varianceQuantity: number;
  reason: VarianceReason | string | null;
  note: string | null;
  createdAt: string;
}

export interface DailyTankDipSourceRow {
  tankId: string;
  tankName: string;
  productId: string;
  productName: string;
  productCode: string | null;
  productUnit: string;
  varianceTolerancePct: string | number | null;
  openingQuantity: number;
  receivedQuantity: number;
  soldQuantity: number;
  adjustedQuantity: number;
  latestDip: DailyTankDipLatest | null;
}

export interface DailyTankDipsSnapshot {
  openShiftAtStation: boolean;
  tanks: DailyTankDipSourceRow[];
}

export interface DailyTankDipsQuery {
  organizationId: string;
  stationId: string;
  businessDate: string;
}

export interface DailyTankDipsReader {
  read(query: DailyTankDipsQuery): Promise<DailyTankDipsSnapshot>;
}

export interface DailyTankDipRow {
  tankId: string;
  tankName: string;
  productId: string;
  productName: string;
  productCode: string | null;
  productUnit: string;
  varianceTolerancePct: number;
  openingQuantity: number;
  receivedQuantity: number;
  soldQuantity: number;
  adjustedQuantity: number;
  expectedQuantity: number;
  latestDip: DailyTankDipLatest | null;
}

export interface DailyTankDipsResult {
  businessDate: string;
  currentBusinessDate: string;
  isToday: boolean;
  openShiftAtStation: boolean;
  tanks: DailyTankDipRow[];
}

export interface GetDailyTankDipsCommand {
  stationId: string;
  businessDate?: string;
}

const schema = z.object({
  stationId: z.string().min(1, 'stationId is required'),
  businessDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'businessDate must be YYYY-MM-DD')
    .optional(),
});

/**
 * Daily dip entry grid read model (#729): every active tank at a station for
 * one business day with its opening stock, receipts, metered sales, adjustments,
 * expected closing book stock, per-product tolerance, and latest recorded dip.
 */
export class GetDailyTankDips implements UseCase<GetDailyTankDipsCommand, DailyTankDipsResult> {
  constructor(private readonly deps: { reader: DailyTankDipsReader }) {}

  async execute(
    input: GetDailyTankDipsCommand,
    ctx: ExecutionContext,
  ): Promise<Result<DailyTankDipsResult>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError('Invalid GetDailyTankDips query', { issues: parsed.error.flatten() }),
      );
    }
    const cmd = parsed.data;
    if (ctx.stationId && ctx.stationId !== cmd.stationId) {
      return err(notFoundError('Station', cmd.stationId));
    }

    const currentBusinessDate = resolveBusinessDate({
      now: ctx.clock.now(),
      timeZone: ctx.timeZone,
      dayStartsAt: ctx.businessDayStartsAt,
    });
    const businessDate = cmd.businessDate ?? currentBusinessDate;

    const snapshot = await this.deps.reader.read({
      organizationId: ctx.organizationId,
      stationId: cmd.stationId,
      businessDate,
    });

    return ok({
      businessDate,
      currentBusinessDate,
      isToday: businessDate === currentBusinessDate,
      openShiftAtStation: snapshot.openShiftAtStation,
      tanks: snapshot.tanks.map((t) => ({
        tankId: t.tankId,
        tankName: t.tankName,
        productId: t.productId,
        productName: t.productName,
        productCode: t.productCode,
        productUnit: t.productUnit,
        varianceTolerancePct: resolveProductVarianceTolerance(t.varianceTolerancePct),
        openingQuantity: t.openingQuantity,
        receivedQuantity: t.receivedQuantity,
        soldQuantity: t.soldQuantity,
        adjustedQuantity: t.adjustedQuantity,
        expectedQuantity:
          t.openingQuantity + t.receivedQuantity - t.soldQuantity + t.adjustedQuantity,
        latestDip: t.latestDip,
      })),
    });
  }
}
