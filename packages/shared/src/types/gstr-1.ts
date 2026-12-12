/** GSTR-1 (R14, #751): outward GST supplies for one return period. Fuel is excluded. */
export interface Gstr1TaxSplit {
  /** Taxable value in rupees. */
  taxable: number;
  /** Integrated GST in rupees. */
  igst: number;
  /** Central GST in rupees. */
  cgst: number;
  /** State GST in rupees. */
  sgst: number;
  /** Compensation cess in rupees. */
  cess: number;
}

/** Table 4A: one row per GST invoice and rate, to a registered customer. */
export interface Gstr1B2bRow extends Gstr1TaxSplit {
  gstin: string;
  name: string;
  invoiceNo: string;
  /** Business Date `YYYY-MM-DD`. */
  date: string;
  placeOfSupply: string;
  /** GST rate percentage, e.g. 18. */
  rate: number;
  /** Invoice value for this invoice + rate in rupees. */
  value: number;
  /** What the invoice was for, printed small under the customer. */
  items: string;
}

/** Table 7: B2C small supplies, one row per place of supply and rate. */
export interface Gstr1B2csRow extends Gstr1TaxSplit {
  placeOfSupply: string;
  /** GST rate percentage, e.g. 18. */
  rate: number;
}

/** Table 12: one row per HSN / SAC + rate, in B2B or B2C. */
export interface Gstr1HsnRow extends Gstr1TaxSplit {
  tab: 'B2B' | 'B2C';
  hsn: string;
  description: string;
  uqc: string;
  qty: number;
  /** GST rate percentage, e.g. 18. */
  rate: number;
}

/** Table 13: one invoice series. */
export interface Gstr1DocRow {
  nature: string;
  from: string;
  to: string;
  total: number;
  cancelled: number;
}

/** How B2CS is reached from in-scope GST sales. */
export interface Gstr1B2csBuildUp {
  label: string;
  taxable: number;
  tax: number;
  sign: 1 | -1;
}

export interface Gstr1Data {
  filters: {
    /** Human-readable inclusive return period. */
    period: string;
    gstin: string;
    station: string;
  };
  b2b: Gstr1B2bRow[];
  b2cs: Gstr1B2csRow[];
  b2csBuildUp: Gstr1B2csBuildUp[];
  hsn: Gstr1HsnRow[];
  docs: Gstr1DocRow[];
}

export interface Gstr1Report extends Gstr1Data {
  stationId: string;
  from: string;
  to: string;
  generatedAt: string;
}

export interface Gstr1ReportQuery {
  stationId: string;
  from: string;
  to: string;
}
