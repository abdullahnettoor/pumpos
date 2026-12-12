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

export interface ProductPurchasesSource {
  lines: ProductPurchaseLine[];
}
export interface ProductPurchasesReadQuery {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
  supplierId?: string;
  productId?: string;
}
export interface ProductPurchasesReader {
  read(query: ProductPurchasesReadQuery): Promise<ProductPurchasesSource>;
}
