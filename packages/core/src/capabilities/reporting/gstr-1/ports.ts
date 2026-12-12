export interface Gstr1SourceLine {
  saleId: string;
  documentNumber: string;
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

export interface Gstr1Source {
  lines: Gstr1SourceLine[];
  stationName?: string;
  stationGstin?: string;
  /** Station GST state code used when a sale has no customer place of supply. */
  stationStateCode?: string;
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
