import type { ProductType } from '@pump/shared';

export interface DssrSnapshot {
  id: string;
  organizationId: string;
  stationId: string;
  businessDate: string;
  snapshotData: Record<string, unknown>;
  generatedAt: string;
}

export interface DssrSnapshotRepository {
  findByStationDate(
    organizationId: string,
    stationId: string,
    businessDate: string,
  ): Promise<DssrSnapshot | null>;
  save(snapshot: DssrSnapshot): Promise<void>;
}

export interface DssrShiftSummary {
  shiftId: string;
  templateName?: string | null;
  closedAt?: string | null;
  /**
   * The shift's position within its business day — the `N` of the human
   * `YYYYMMDD-N` label (see `formatShiftLabel` in `@pump/shared`). Counted over
   * every shift of the day, voided included, so labels never renumber.
   */
  shiftSequence?: number | null;
  snapshot: Record<string, unknown>;
}
export interface DssrPurchase {
  amount: number;
}
export interface DssrSale {
  paymentMethod: string;
  saleType: string;
  totalAmount: number;
}

/** Merchandise sale line item, for COGS = Σ qty × product cost basis. */
export interface DssrSaleItem {
  productId: string;
  quantity: number;
  /** Line revenue (net of nothing extra — the sale line total). */
  revenue: number;
  /** T5 — output-tax split frozen on the line at capture. */
  taxCategory?: string | null;
  taxableAmount?: number | null;
  cgst?: number | null;
  sgst?: number | null;
  igst?: number | null;
  /** Fuel VAT — outside GST, never summed with it. */
  vat?: number | null;
  cess?: number | null;
}

/** Customer-ledger credit sale (receivable) created during the business day. */
export interface DssrCreditSale {
  customerType: string;
  amount: number;
}

/**
 * An OMC Card Sale of the business day: fuel paid by an Oil Marketing Company
 * card, settled to the OMC Wallet. Not a receivable and not a `sales` row, so
 * without this the day's sales summary shows it nowhere.
 */
export interface DssrOmcCardSale {
  amount: number;
}

/** Business-day tank dip / physical-count reconciliation. */
export interface DssrStockVariance {
  /** The dipped tank (null for an item count). Added to the snapshot so readers need not match by name. */
  tankId?: string | null;
  productId?: string | null;
  tankName: string;
  productName: string;
  /** Measurement unit of the product (e.g. 'Litre', 'Piece'). */
  unit: string;
  /** 'BULK' (fuel tanks, volume) | 'ITEM' (packaged merchandise, count) | 'NONE'. */
  inventoryType: string;
  expectedQuantity: number;
  actualQuantity: number;
  varianceQuantity: number;
  reason: string | null;
  /**
   * The tank's stock movement over the day, from `stock_movements` (BULK rows
   * only; absent for a dip with no tank). Frozen into the snapshot beside the
   * dip so a Stock movement view never recomputes it. Snapshots frozen before
   * #395 lack these keys.
   */
  tankMovement?: DssrTankMovementSource;
}

/**
 * One tank's litres across a Business Day, summed from `stock_movements` by the
 * reader. `composeDssr` derives the closing book from them, so
 * `opening + received - sold + adjusted = closing` and `actualQuantity -
 * closing` is the dip variance.
 */
export interface DssrTankMovementSource {
  tankId: string;
  /** Book stock before the day: Σ movements of earlier Business Days. */
  openingQuantity: number;
  /** Product Purchases and measured Decantations delivered into the tank on the day. */
  receivedQuantity: number;
  /** Net metered litres dispensed on the day (a positive number). */
  soldQuantity: number;
  /** Other day movements (Adjustment, OpeningBalance); dip reconciliations are excluded. */
  adjustedQuantity: number;
}

/**
 * Everything anchored to a single business day, used to compose the DSSR.
 * Sales-only (ADR 0005): Office Records (collections, expenses, income,
 * supplier payments) are dated by Entry Date and live in the Daily Cash Book.
 */
export interface DssrSourceData {
  shiftSummaries: DssrShiftSummary[];
  purchases: DssrPurchase[];
  sales: DssrSale[];
  creditSales: DssrCreditSale[];
  /** The day's OMC Card Sales, anchored to the Business Day like Credit Sales. */
  omcCardSales: DssrOmcCardSale[];
  stockVariances: DssrStockVariance[];
  /** Merchandise sale line items (productId + qty) for merchandise COGS. */
  saleItems: DssrSaleItem[];
  /**
   * productId → { name, code, costBasis } for fuel roll-up + COGS, plus the
   * category merchandise lines are grouped under (#392): the product's
   * `productType`, normalised by the reader through `productCategoryOf`.
   */
  products: Record<
    string,
    {
      name: string;
      code: string;
      unit: string;
      costBasis: number;
      productType?: ProductType | null;
      varianceTolerancePct?: string | number | null;
    }
  >;
  /** nozzleId → nozzle name. */
  nozzles: Record<string, string>;
}

export interface DssrDataReader {
  readBusinessDay(businessDayId: string): Promise<DssrSourceData>;
}
