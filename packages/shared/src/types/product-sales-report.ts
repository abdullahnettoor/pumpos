/**
 * Product-wise Sales report contract (R01, #735).
 *
 * Fuel lines derive from Nozzle Readings in closed Shift Summaries (open
 * Business Days print as a preview). Product lines derive from `sale_items` of
 * Billed and Handover Product Sales (`sale_type <> 'Fuel'`). Fuel carries VAT
 * (never added to GST); products carry GST as frozen on the sale line.
 */

export interface ProductSalesFilters {
  category?: string;
  productId?: string;
  shiftId?: string;
  nozzleId?: string;
  attendantId?: string;
}

export interface ProductSalesQuery extends ProductSalesFilters {
  stationId: string;
  from: string;
  to: string;
}

export interface ProductSalesLine {
  productId: string;
  product: string;
  code: string;
  category: string;
  type: 'Fuel' | 'Product';
  unit: string;
  qty: number;
  avgRate: number;
  minRate: number | null;
  maxRate: number | null;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  vat: number;
  total: number;
}

export interface ProductSalesFuelDetailLine {
  date: string;
  shiftId: string;
  shiftLabel: string;
  shiftTemplateName: string | null;
  nozzleId: string;
  nozzle: string;
  du: string;
  productId: string;
  product: string;
  attendantId: string | null;
  attendant: string;
  opening: number;
  closing: number;
  testing: number;
  netL: number;
  unit: string;
  rate: number;
  value: number;
}

export interface ProductSalesFuelColumn {
  productId: string;
  name: string;
  code: string;
  unit: string;
}

export interface ProductSalesDailyRow {
  date: string;
  isPreview: boolean;
  /** Null when fuel lines mix incompatible units (e.g. `L` + `kg`). */
  fuelL: number | null;
  ratesByProduct: Record<string, number | null>;
  fuelValue: number;
  productValue: number;
  total: number;
}

export interface ProductSalesPreviousPeriod {
  from: string;
  to: string;
  label: string;
  total: number;
  fuelL: number;
  productValue: number;
}

export interface ProductSalesFilterOptions {
  categories: string[];
  products: Array<{ id: string; name: string; category: string; type: 'Fuel' | 'Product' }>;
  shifts: Array<{ id: string; label: string; templateName: string | null; businessDate: string }>;
  nozzles: Array<{ id: string; name: string; duName: string; productId: string }>;
  attendants: Array<{ id: string; name: string }>;
}

export interface ProductSalesReport {
  stationId: string;
  from: string;
  to: string;
  generatedAt: string;
  filters: {
    [K in keyof ProductSalesFilters]-?: string | null;
  };
  previewDates: string[];
  kpis: {
    totalSales: number;
    fuelVolume: number;
    fuelUnit: string | null;
    productSales: number;
    gstTotal: number;
    vatTotal: number;
  };
  lines: ProductSalesLine[];
  fuelDetail: ProductSalesFuelDetailLine[];
  fuelColumns: ProductSalesFuelColumn[];
  daily: ProductSalesDailyRow[];
  /** Null when filtered to a single Shift (`shiftId`), which has no prior-period counterpart. */
  previous: ProductSalesPreviousPeriod | null;
  availableFilters: ProductSalesFilterOptions;
}
