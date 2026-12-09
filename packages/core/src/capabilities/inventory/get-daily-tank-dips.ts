import { z } from 'zod';
import {
  resolveBusinessDate,
  resolveProductVarianceTolerance,
  type VarianceReason,
} from '@pump/shared';
import { err, notFoundError, ok, validationError } from '../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../kernel/index.js';

export type DailyDipBusinessDayStatus = 'OPEN' | 'CLOSED' | 'NOT_OPENED';

export interface DailyTankDipLatest {
  id: string;
  actualQuantity: number;
  expectedQuantity: number;
  varianceQuantity: number;
  reason: VarianceReason | null;
  note: string | null;
  createdAt: string;
}

export interface DailyTankDipBase {
  tankId: string;
  tankName: string;
  productId: string;
  productName: string;
  productCode: string | null;
  productUnit: string;
  openingQuantity: number;
  receivedQuantity: number;
  soldQuantity: number;
  adjustedQuantity: number;
  latestDip: DailyTankDipLatest | null;
}

export interface DailyTankDipSourceRow extends DailyTankDipBase {
  varianceTolerancePct: number | null;
}

export interface DailyTankDipsSnapshot {
  businessDayStatus: DailyDipBusinessDayStatus;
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

export interface DailyTankDipRow extends DailyTankDipBase {
  varianceTolerancePct: number;
  expectedQuantity: number;
}

export interface DailyTankDipsResult {
  businessDate: string;
  currentBusinessDate: string;
  isToday: boolean;
  businessDayStatus: DailyDipBusinessDayStatus;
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
 * one Business Day with its opening stock, receipts, metered sales, adjustments,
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
      businessDayStatus: snapshot.businessDayStatus,
      openShiftAtStation: snapshot.openShiftAtStation,
      tanks: snapshot.tanks.map((t) => ({
        tankId: t.tankId,
        tankName: t.tankName,
        productId: t.productId,
        productName: t.productName,
        productCode: t.productCode,
        productUnit: t.productUnit,
        openingQuantity: t.openingQuantity,
        receivedQuantity: t.receivedQuantity,
        soldQuantity: t.soldQuantity,
        adjustedQuantity: t.adjustedQuantity,
        latestDip: t.latestDip,
        varianceTolerancePct: resolveProductVarianceTolerance(t.varianceTolerancePct),
        expectedQuantity:
          t.openingQuantity + t.receivedQuantity - t.soldQuantity + t.adjustedQuantity,
      })),
    });
  }
}
