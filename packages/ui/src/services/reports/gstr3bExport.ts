import type { Gstr3bReport, Gstr3bTaxHead } from '@pump/shared';
import type { CsvColumn } from '../exportCsv.js';

export interface Gstr3bCsvRow {
  section: string;
  code?: string;
  label?: string;
  detail?: string;
  taxable?: number;
  igst?: number;
  cgst?: number;
  sgst?: number;
  cess?: number;
  totalTax?: number;
  head?: Gstr3bTaxHead;
  payable?: number;
  itc?: number;
  cash?: number;
  carried?: number;
  gstr1Table?: string;
  date?: string;
  supplier?: string;
  gstin?: string;
  invoiceNo?: string;
}

const HEAD_LABEL: Record<Gstr3bTaxHead, string> = {
  igst: 'Integrated tax (IGST)',
  cgst: 'Central tax (CGST)',
  sgst: 'State tax (SGST)',
  cess: 'Cess',
};

export function gstr3bCsvRows(report: Gstr3bReport): Gstr3bCsvRow[] {
  const rows: Gstr3bCsvRow[] = [];

  for (const row of report.outward) {
    rows.push({
      section: '3.1 — Outward supplies',
      code: row.code,
      label: row.label,
      detail: row.detail,
      taxable: row.taxable,
      igst: row.tax?.igst,
      cgst: row.tax?.cgst,
      sgst: row.tax?.sgst,
      cess: row.tax?.cess,
    });
  }
  rows.push({
    section: '3.1 — GSTR-1 check (4A + 7)',
    taxable: report.gstr1.taxable,
    igst: report.gstr1.tax.igst,
    cgst: report.gstr1.tax.cgst,
    sgst: report.gstr1.tax.sgst,
    cess: report.gstr1.tax.cess,
  });

  for (const row of report.itcAvailable) {
    if (row.unsupported) continue;
    rows.push({
      section: '4(A) ITC available',
      code: row.code,
      label: row.label,
      igst: row.tax?.igst,
      cgst: row.tax?.cgst,
      sgst: row.tax?.sgst,
      cess: row.tax?.cess,
    });
  }
  for (const row of report.itcReversed) {
    rows.push({
      section: '4(B) ITC reversed',
      code: row.code,
      label: row.label,
      igst: row.tax?.igst,
      cgst: row.tax?.cgst,
      sgst: row.tax?.sgst,
      cess: row.tax?.cess,
    });
  }
  rows.push({
    section: '4(C) Net ITC available (A − B)',
    igst: report.itcNet.igst,
    cgst: report.itcNet.cgst,
    sgst: report.itcNet.sgst,
    cess: report.itcNet.cess,
  });

  for (const row of report.payment) {
    rows.push({
      section: '6.1 — Payment of tax',
      head: row.head,
      label: HEAD_LABEL[row.head],
      payable: row.payable,
      itc: row.itc,
      cash: row.cash,
      carried: row.carried,
    });
  }
  rows.push({
    section: '6.1 — Payment of tax total',
    payable: report.paymentTotals.payable,
    itc: report.paymentTotals.itc,
    cash: report.paymentTotals.cash,
    carried: report.paymentTotals.carried,
  });

  for (const row of report.outputSources) {
    rows.push({
      section: 'Output source',
      label: row.label,
      gstr1Table: row.gstr1Table,
      taxable: row.taxable,
      cgst: row.cgst,
      sgst: row.sgst,
      igst: row.igst,
      cess: row.cess,
      totalTax: row.totalTax,
    });
  }
  for (const row of report.itcSources) {
    rows.push({
      section: 'ITC source — product Purchases',
      date: row.date,
      supplier: row.supplier,
      gstin: row.gstin,
      invoiceNo: row.invoiceNo,
      taxable: row.taxable,
      cgst: row.cgst,
      sgst: row.sgst,
      igst: row.igst,
      cess: row.cess,
    });
  }

  return rows;
}

export const GSTR3B_CSV_COLUMNS: CsvColumn<Gstr3bCsvRow>[] = [
  { header: 'Section', value: (row) => row.section },
  { header: 'Code', value: (row) => row.code },
  { header: 'Label', value: (row) => row.label },
  { header: 'Detail', value: (row) => row.detail },
  { header: 'Tax head', value: (row) => row.head },
  { header: 'Taxable', value: (row) => row.taxable },
  { header: 'IGST', value: (row) => row.igst },
  { header: 'CGST', value: (row) => row.cgst },
  { header: 'SGST', value: (row) => row.sgst },
  { header: 'Cess', value: (row) => row.cess },
  { header: 'Total tax', value: (row) => row.totalTax },
  { header: 'Tax payable', value: (row) => row.payable },
  { header: 'Paid through ITC', value: (row) => row.itc },
  { header: 'Paid in cash', value: (row) => row.cash },
  { header: 'ITC carried forward', value: (row) => row.carried },
  { header: 'GSTR-1 table', value: (row) => row.gstr1Table },
  { header: 'Date', value: (row) => row.date },
  { header: 'Supplier', value: (row) => row.supplier },
  { header: 'Supplier GSTIN', value: (row) => row.gstin },
  { header: 'Invoice no', value: (row) => row.invoiceNo },
];
