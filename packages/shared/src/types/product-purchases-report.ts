export interface ProductPurchaseLine {
  date: string;
  supplierId: string;
  supplier: string;
  gstin: string;
  billNo: string;
  billDate: string;
  productId: string;
  product: string;
  category: string;
  type: 'Fuel' | 'Product';
  unit: string;
  qty: number;
  rate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  vat: number;
  total: number;
}

export interface ProductPurchasesReportQuery {
  stationId: string;
  from: string;
  to: string;
  supplierId?: string;
  productId?: string;
  category?: string;
}

export interface ProductPurchasesTotals {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  vat: number;
  total: number;
  gst: number;
}

export interface ProductPurchaseSummary {
  productId: string;
  product: string;
  category: string;
  type: 'Fuel' | 'Product';
  unit: string;
  invoices: number;
  qty: number;
  avgRate: number;
  totals: ProductPurchasesTotals;
}

export interface ProductPurchaseSupplierSummary {
  supplierId: string;
  supplier: string;
  gstin: string;
  invoices: number;
  hasFuel: boolean;
  hasProduct: boolean;
  totals: ProductPurchasesTotals;
}

export interface ProductPurchaseTypeSummary {
  type: 'Fuel' | 'Product';
  invoices: number;
  qty: number;
  totals: ProductPurchasesTotals;
}

export interface ProductPurchasesReport {
  from: string;
  to: string;
  generatedAt: string;
  filters: { period: string; supplier: string; product: string; category: string };
  lines: ProductPurchaseLine[];
  productOrder: string[];
  totals: ProductPurchasesTotals;
  fuelTotals: ProductPurchasesTotals;
  productTotals: ProductPurchasesTotals;
  fuelSummary: ProductPurchaseTypeSummary;
  productSummary: ProductPurchaseTypeSummary;
  invoices: number;
  byProduct: ProductPurchaseSummary[];
  bySupplier: ProductPurchaseSupplierSummary[];
}
