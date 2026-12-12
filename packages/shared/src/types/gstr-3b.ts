/** GSTR-3B (R15): monthly/return-period GST summary. First version. */
export type Gstr3bTaxHead = 'igst' | 'cgst' | 'sgst' | 'cess';

export interface Gstr3bTaxHeads {
  /** Integrated GST in rupees. */
  igst: number;
  /** Central GST in rupees. */
  cgst: number;
  /** State GST in rupees. */
  sgst: number;
  /** Compensation cess in rupees. */
  cess: number;
}

export interface Gstr3bOutwardRow {
  /** GSTR-3B row code, e.g. `a`, `b`, `c`, `d`, `e`. */
  code: string;
  label: string;
  detail?: string;
  /** Taxable value in rupees. Absent means nil; `unsupported` means PumpOS cannot capture it yet. */
  taxable?: number;
  tax?: Gstr3bTaxHeads;
  unsupported?: boolean;
}

export interface Gstr3bItcRow {
  /** GSTR-3B row code, e.g. `(1)`, `(2)`, `(5)`. */
  code: string;
  label: string;
  tax?: Gstr3bTaxHeads;
  unsupported?: boolean;
}

/** One GST product Purchase invoice whose GST is claimed as ITC. */
export interface Gstr3bItcSource {
  /** Business Date / Entry Date `YYYY-MM-DD`. */
  date: string;
  supplier: string;
  /** Supplier GSTIN. */
  gstin: string;
  invoiceNo: string;
  /** Taxable value in rupees. */
  taxable: number;
  cgst: number;
  sgst: number;
  /** Integrated GST in rupees, when present on the source purchase. */
  igst?: number;
  /** Compensation cess in rupees, when present on the source purchase. */
  cess?: number;
}

/** Where 3.1(a) comes from, by kind of supply. */
export interface Gstr3bOutputSource {
  label: string;
  gstr1Table: string;
  /** Taxable value in rupees. */
  taxable: number;
  cgst: number;
  sgst: number;
  /** Integrated GST in rupees; included for full reconciliation when present. */
  igst?: number;
  /** Compensation cess in rupees; included for full reconciliation when present. */
  cess?: number;
  /** Core-computed total tax (IGST + CGST + SGST + Cess). */
  totalTax: number;
}

export type Gstr3bPaymentHead = Gstr3bTaxHead;

export interface Gstr3bOutputSourceTotals {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  /** Core-computed total tax (IGST + CGST + SGST + Cess). */
  totalTax: number;
}

export interface Gstr3bItcSourceTotals {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
}

export interface Gstr3bPaymentLine {
  head: Gstr3bPaymentHead;
  /** Tax payable for this head in rupees. */
  payable: number;
  /** Paid through same-head ITC in rupees. */
  itc: number;
  /** Paid in cash in rupees. */
  cash: number;
  /** ITC carried forward in rupees. */
  carried: number;
}

export interface Gstr3bPaymentTotals {
  payable: number;
  itc: number;
  cash: number;
  carried: number;
}

export interface Gstr3bKpis {
  /** Total output GST on 3.1(a). */
  outputGst: number;
  /** Net ITC available (A − B). */
  netItc: number;
  /** Tax left to pay in cash. */
  payableInCash: number;
  /** Non-GST outward supplies — fuel (VAT). */
  nonGstFuel: number;
}

export interface Gstr3bReconciliation {
  /** 3.1(a) equals GSTR-1 (4A + 7) for the period. */
  gstr1Agrees: boolean;
  /** 3.1(a) also equals the output-source breakdown. */
  outputSourcesAgree: boolean;
  /** Net ITC equals available ITC minus reversed ITC. */
  itcReconciles: boolean;
}

export interface Gstr3bData {
  filters: {
    /** Human-readable inclusive return period. */
    period: string;
    gstin: string;
    station: string;
  };
  outward: Gstr3bOutwardRow[];
  /** GSTR-1 totals for the same period: 3.1(a) must agree with them. */
  gstr1: { taxable: number; tax: Gstr3bTaxHeads };
  itcAvailable: Gstr3bItcRow[];
  itcReversed: Gstr3bItcRow[];
  itcSources: Gstr3bItcSource[];
  outputSources: Gstr3bOutputSource[];
  /** Core-computed totals for the output-source breakdown. */
  outputSourceTotals: Gstr3bOutputSourceTotals;
  /** Core-computed totals for the per-purchase ITC source list. */
  itcSourceTotals: Gstr3bItcSourceTotals;
  /** Net ITC per head after reversals. */
  itcNet: Gstr3bTaxHeads;
  /** 6.1 payment of tax, per head. Same-head ITC is set off first; rest is paid in cash. */
  payment: Gstr3bPaymentLine[];
  paymentTotals: Gstr3bPaymentTotals;
  kpis: Gstr3bKpis;
  reconciliation: Gstr3bReconciliation;
}

export interface Gstr3bReport extends Gstr3bData {
  stationId: string;
  /** Inclusive Business Date / Entry Date `YYYY-MM-DD`. */
  from: string;
  /** Inclusive Business Date / Entry Date `YYYY-MM-DD`. */
  to: string;
  generatedAt: string;
}

export interface Gstr3bReportQuery {
  stationId: string;
  from: string;
  to: string;
}
