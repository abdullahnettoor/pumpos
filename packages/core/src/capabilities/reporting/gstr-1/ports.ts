export interface Gstr1SourceLine {
  saleId: string;
  documentNumber: string;
  /** Generated GST invoice number from `invoices.invoice_number`, when present. */
  invoiceNumber?: string;
  createdAt: string;
  /** Business Date `YYYY-MM-DD`. */
  date: string;
  /** Frozen tax category; only `GST` is in scope. */
  taxCategory: string;
  /** `FUEL` is explicitly out of scope. */
  productType: string;
  /** `Fuel` is explicitly out of scope. */
  saleType: string;
  productName: string;
  productUnit?: string;
  quantity: number;
  hsnCode?: string;
  description?: string;
  uqc?: string;
  gstRate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  /** Total charged for this source line, including its tax. */
  lineTotal: number;
  customerGstin?: string;
  customerName?: string;
  /** GST state code, e.g. `32`, or printable place-of-supply label. */
  placeOfSupply?: string;
}

/** GST-bearing Income Office Record (`other_income`), anchored by Entry Date. */
export interface Gstr1IncomeLine {
  incomeId: string;
  /** Entry Date `YYYY-MM-DD`. */
  date: string;
  /** Frozen tax category; only `GST` is in scope. */
  taxCategory: string;
  categoryName: string;
  description?: string;
  hsnCode?: string;
  gstRate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  /** GST state code, e.g. `32`, or printable place-of-supply label. */
  placeOfSupply?: string;
}

export interface Gstr1Source {
  lines: Gstr1SourceLine[];
  /** Optional GST-bearing Income Office Records in the return period. */
  incomeLines?: Gstr1IncomeLine[];
  /** Fuel sales value in the period (outside GST, left out of every table). */
  fuelExcluded?: number;
  stationName?: string;
  stationGstin?: string;
}

export interface Gstr1ReadQuery {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
}

export interface Gstr1Reader {
  read(query: Gstr1ReadQuery): Promise<Gstr1Source>;
}
