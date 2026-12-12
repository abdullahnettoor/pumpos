import type { Gstr1Report } from '@pump/shared';
import type { CsvColumn } from '../exportCsv.js';

export interface Gstr1CsvRow {
  section: string;
  gstin?: string;
  name?: string;
  invoiceNo?: string;
  date?: string;
  placeOfSupply?: string;
  rate?: number;
  taxable?: number;
  igst?: number;
  cgst?: number;
  sgst?: number;
  cess?: number;
  value?: number;
  hsn?: string;
  description?: string;
  uqc?: string;
  qty?: number;
  totalTax?: number;
  nature?: string;
  from?: string;
  to?: string;
  total?: number;
  cancelled?: number;
  netIssued?: number;
}

const totalTax = (row: { igst: number; cgst: number; sgst: number; cess: number }): number =>
  Math.round((row.igst + row.cgst + row.sgst + row.cess + Number.EPSILON) * 100) / 100;

export function gstr1CsvRows(report: Gstr1Report): Gstr1CsvRow[] {
  const rows: Gstr1CsvRow[] = [];
  for (const row of report.b2b) {
    rows.push({
      section: 'Table 4A — B2B invoices',
      gstin: row.gstin,
      name: row.name,
      invoiceNo: row.invoiceNo,
      date: row.date,
      placeOfSupply: row.placeOfSupply,
      rate: row.rate,
      taxable: row.taxable,
      igst: row.igst,
      cgst: row.cgst,
      sgst: row.sgst,
      cess: row.cess,
      value: row.value,
    });
  }
  for (const row of report.b2cs) {
    rows.push({
      section: 'Table 7 — B2C small',
      placeOfSupply: row.placeOfSupply,
      rate: row.rate,
      taxable: row.taxable,
      igst: row.igst,
      cgst: row.cgst,
      sgst: row.sgst,
      cess: row.cess,
    });
  }
  for (const row of report.hsn) {
    rows.push({
      section: `Table 12 — HSN (${row.tab})`,
      hsn: row.hsn,
      description: row.description,
      uqc: row.uqc,
      qty: row.qty,
      rate: row.rate,
      taxable: row.taxable,
      igst: row.igst,
      cgst: row.cgst,
      sgst: row.sgst,
      cess: row.cess,
      totalTax: totalTax(row),
    });
  }
  for (const row of report.docs) {
    rows.push({
      section: 'Table 13 — Documents issued',
      nature: row.nature,
      from: row.from,
      to: row.to,
      total: row.total,
      cancelled: row.cancelled,
      netIssued: row.total - row.cancelled,
    });
  }
  return rows;
}

export const GSTR1_CSV_COLUMNS: CsvColumn<Gstr1CsvRow>[] = [
  { header: 'Section', value: (row) => row.section },
  { header: 'Customer GSTIN', value: (row) => row.gstin },
  { header: 'Customer name', value: (row) => row.name },
  { header: 'Invoice no', value: (row) => row.invoiceNo },
  { header: 'Date', value: (row) => row.date },
  { header: 'Place of supply', value: (row) => row.placeOfSupply },
  { header: 'Rate %', value: (row) => row.rate },
  { header: 'Taxable', value: (row) => row.taxable },
  { header: 'IGST', value: (row) => row.igst },
  { header: 'CGST', value: (row) => row.cgst },
  { header: 'SGST', value: (row) => row.sgst },
  { header: 'Cess', value: (row) => row.cess },
  { header: 'Invoice value', value: (row) => row.value },
  { header: 'HSN / SAC', value: (row) => row.hsn },
  { header: 'Description', value: (row) => row.description },
  { header: 'UQC', value: (row) => row.uqc },
  { header: 'Qty', value: (row) => row.qty },
  { header: 'Total tax', value: (row) => row.totalTax },
  { header: 'Nature of document', value: (row) => row.nature },
  { header: 'Sr no from', value: (row) => row.from },
  { header: 'Sr no to', value: (row) => row.to },
  { header: 'Total number', value: (row) => row.total },
  { header: 'Cancelled', value: (row) => row.cancelled },
  { header: 'Net issued', value: (row) => row.netIssued },
];
