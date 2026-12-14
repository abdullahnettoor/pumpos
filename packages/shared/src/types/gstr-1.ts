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

/** Table 12: one row per HSN / SAC + UQC + rate, in B2B or B2C. */
export interface Gstr1HsnRow extends Gstr1TaxSplit {
  tab: 'B2B' | 'B2C';
  hsn: string;
  description: string;
  uqc: string;
  qty: number;
  /** GST rate percentage, e.g. 18. */
  rate: number;
  /** Core-computed total tax (IGST + CGST + SGST + Cess). */
  totalTax: number;
}

/** Table 13: one invoice / document series. */
export interface Gstr1DocRow {
  nature: string;
  from: string;
  to: string;
  total: number;
  cancelled: number;
  /** Core-computed net issued (total - cancelled). */
  netIssued: number;
}

/** How B2CS is reached from in-scope GST supplies. */
export interface Gstr1B2csBuildUp {
  label: string;
  taxable: number;
  tax: number;
  sign: 1 | -1;
}

/** Core-computed tax totals for a section or reconciliation check. */
export interface Gstr1TaxTotals extends Gstr1TaxSplit {
  totalTax: number;
}

/** Core-computed totals for KPI strip, table footers, and HSN ↔ 4A + 7 reconciliation. */
export interface Gstr1Totals {
  /** Table 4A + Table 7 combined. */
  all: Gstr1TaxTotals;
  /** Table 4A (B2B) totals. */
  b2b: Gstr1TaxTotals & { value: number; invoiceCount: number };
  /** Table 7 (B2CS) totals. */
  b2cs: Gstr1TaxTotals;
  /** B2CS build-up net total (= B2CS). */
  b2csBuildUp: { taxable: number; tax: number };
  /** Table 12 (HSN) overall totals. */
  hsn: Gstr1TaxTotals;
  /** Table 12 (HSN) subtotals per B2B / B2C tab. */
  hsnByTab: {
    B2B: Gstr1TaxTotals;
    B2C: Gstr1TaxTotals;
  };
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
  /** Fuel sales value in the period: outside GST, left out of every table. */
  fuelExcluded: number;
  /** Core-computed totals and reconciliation figures. */
  totals: Gstr1Totals;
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
