import type { TankVariationFilters, TankVariationReport, VarianceReason } from '@pump/shared';

export interface TankVariationReportQuery extends TankVariationFilters {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
}

export interface TankVariationTankSource {
  tankId: string;
  tankName: string;
  productId: string;
  productName: string;
  productCode: string;
  capacity: number;
  unit: string;
  costPrice: number | null;
  varianceTolerancePct: number | null;
  openingBeforeRange: number;
}

export interface TankVariationDayMovementSource {
  businessDate: string;
  dayStatus: string;
  tankId: string;
  receipts: number;
  loads: number;
  sales: number;
  adjusted: number;
  dipClosing: number | null;
  reason: VarianceReason | null;
  note: string | null;
}

export interface TankVariationReportSource {
  days: Array<{ businessDate: string; status: string }>;
  tanks: TankVariationTankSource[];
  movements: TankVariationDayMovementSource[];
  filterOptions: {
    tanks: Array<{
      id: string;
      name: string;
      productId: string;
      productName: string;
      productCode: string;
    }>;
    fuels: Array<{
      id: string;
      name: string;
      code: string;
    }>;
  };
}

export interface TankVariationReportReader {
  read(query: TankVariationReportQuery): Promise<TankVariationReportSource>;
}

export type { TankVariationReport };
