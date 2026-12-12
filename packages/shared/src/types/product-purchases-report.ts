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
  unit: 'L' | 'Nos';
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

export interface ProductPurchasesReport {
  filters: { period: string; supplier: string; product: string; category: string };
  lines: ProductPurchaseLine[];
  productOrder: string[];
}
