import type { Gstr3bReport } from '@pump/shared';

const nilTax = () => ({ igst: 0, cgst: 0, sgst: 0, cess: 0 });

export const gstr3bTestReport: Gstr3bReport = {
  stationId: '22222222-2222-4222-8222-222222222222',
  from: '2026-12-01',
  to: '2026-12-31',
  generatedAt: '2026-12-12T06:00:00.000Z',
  filters: {
    period: '1–31 Dec 2026',
    gstin: '32AAKFS4821M1Z7',
    station: 'Sree Lakshmi Fuels',
  },
  outward: [
    {
      code: 'a',
      label: 'Outward taxable supplies (other than zero, nil rated, exempted)',
      detail: 'Product Sales + Income with GST',
      taxable: 100,
      tax: { igst: 0, cgst: 9, sgst: 9, cess: 0 },
    },
    { code: 'b', label: 'Outward taxable supplies (zero rated)', taxable: 0, tax: nilTax() },
    { code: 'c', label: 'Other outward supplies (nil rated, exempted)', taxable: 0, tax: nilTax() },
    {
      code: 'd',
      label: 'Inward supplies (liable to reverse charge) — not supported yet',
      unsupported: true,
    },
    {
      code: 'e',
      label: 'Non-GST outward supplies — fuel (VAT)',
      detail: 'Petrol, Diesel, XP95 from nozzle readings, VAT inclusive',
      taxable: 500,
    },
  ],
  gstr1: { taxable: 100, tax: { igst: 0, cgst: 9, sgst: 9, cess: 0 } },
  itcAvailable: [
    {
      code: '(1)–(4)',
      label: 'Imports, reverse charge, ISD — not supported yet',
      unsupported: true,
    },
    {
      code: '(5)',
      label: 'All other ITC — product Purchases',
      tax: { igst: 0, cgst: 4.5, sgst: 4.5, cess: 0 },
    },
  ],
  itcReversed: [
    { code: '(1)', label: 'As per rules 38, 42 & 43 and section 17(5)', tax: nilTax() },
    { code: '(2)', label: 'Others', tax: nilTax() },
  ],
  itcSources: [
    {
      date: '2026-12-02',
      supplier: 'Kerala Auto Accessories',
      gstin: '32AAAAA1234A1Z5',
      invoiceNo: 'PUR-1',
      taxable: 50,
      cgst: 4.5,
      sgst: 4.5,
      igst: 0,
      cess: 0,
    },
  ],
  outputSources: [
    {
      label: 'Billed Sales invoiced to GSTIN customers',
      gstr1Table: '4A (B2B)',
      taxable: 100,
      cgst: 9,
      sgst: 9,
      igst: 0,
      cess: 0,
      totalTax: 18,
    },
  ],
  outputSourceTotals: { taxable: 100, cgst: 9, sgst: 9, igst: 0, cess: 0, totalTax: 18 },
  itcSourceTotals: { taxable: 50, cgst: 4.5, sgst: 4.5, igst: 0, cess: 0 },
  itcNet: { igst: 0, cgst: 4.5, sgst: 4.5, cess: 0 },
  payment: [
    { head: 'igst', payable: 0, itc: 0, cash: 0, carried: 0 },
    { head: 'cgst', payable: 9, itc: 4.5, cash: 4.5, carried: 0 },
    { head: 'sgst', payable: 9, itc: 4.5, cash: 4.5, carried: 0 },
    { head: 'cess', payable: 0, itc: 0, cash: 0, carried: 0 },
  ],
  paymentTotals: { payable: 18, itc: 9, cash: 9, carried: 0 },
  kpis: { outputGst: 18, netItc: 9, payableInCash: 9, nonGstFuel: 500 },
  reconciliation: { gstr1Agrees: true, outputSourcesAgree: true, itcReconciles: true },
};
