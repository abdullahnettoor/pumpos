import type { ProductSalesReport, TaxCategory } from '@pump/shared';

export interface ProductSalesReportQuery {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  category?: string;
  productId?: string;
  shiftId?: string;
  nozzleId?: string;
  attendantId?: string;
}

export interface ProductSalesFuelReadingSourceRow {
  businessDate: string;
  dayStatus: string;
  shiftId: string;
  shiftSequence: number | null;
  shiftTemplateName: string | null;
  nozzleId: string;
  nozzleName: string;
  duId: string;
  duName: string;
  productId: string;
  productName: string;
  productCode: string;
  productUnit: string;
  taxCategory: TaxCategory;
  vatRate: number | null;
  attendantId: string | null;
  attendantName: string | null;
  openingReading: number;
  closingReading: number;
  testingVolume: number;
  netVolume: number;
  unitPrice: number;
  salesValue: number;
}

export interface ProductSalesItemSourceRow {
  businessDate: string;
  dayStatus: string;
  shiftId: string;
  attendantId: string | null;
  productId: string;
  productName: string;
  productCode: string;
  productType: string;
  productCategory: string | null;
  unit: string;
  unitPrice: number;
  qty: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  vat: number;
  total: number;
}

export interface ProductSalesReportSource {
  days: Array<{ businessDate: string; status: string }>;
  fuelReadings: ProductSalesFuelReadingSourceRow[];
  productSales: ProductSalesItemSourceRow[];
  previous: {
    total: number;
    fuelL: number;
    productValue: number;
  };
  filterOptions: {
    products: Array<{
      id: string;
      name: string;
      productType: string;
      category: string | null;
    }>;
    shifts: Array<{
      id: string;
      businessDate: string;
      shiftSequence: number | null;
      templateName: string | null;
    }>;
    nozzles: Array<{
      id: string;
      name: string;
      duName: string;
      productId: string;
    }>;
    attendants: Array<{
      id: string;
      name: string;
    }>;
  };
}

export interface ProductSalesReportReader {
  read(query: ProductSalesReportQuery): Promise<ProductSalesReportSource>;
}

export type { ProductSalesReport };
