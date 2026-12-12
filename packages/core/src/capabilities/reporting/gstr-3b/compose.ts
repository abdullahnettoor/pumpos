import { num, round2 } from '@pump/shared';
import type {
  Gstr3bData,
  Gstr3bItcRow,
  Gstr3bItcSource,
  Gstr3bOutwardRow,
  Gstr3bOutputSource,
  Gstr3bOutputSourceTotals,
  Gstr3bItcSourceTotals,
  Gstr3bPaymentLine,
  Gstr3bPaymentTotals,
  Gstr3bReport,
  Gstr3bTaxHead,
  Gstr3bTaxHeads,
} from '@pump/shared';
import { composeGstr1Report } from '../gstr-1/compose.js';
import type { Gstr1IncomeLine, Gstr1Source, Gstr1SourceLine } from '../gstr-1/ports.js';

export interface ComposeGstr3bReportOptions {
  stationId: string;
  from: string;
  to: string;
  period: string;
}

type SourceLine = Gstr1SourceLine | Gstr1IncomeLine;

const HEADS: readonly Gstr3bTaxHead[] = ['igst', 'cgst', 'sgst', 'cess'];

const trim = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const r2 = (value: unknown): number => round2(num(value));
const zero = (): Gstr3bTaxHeads => ({ igst: 0, cgst: 0, sgst: 0, cess: 0 });

function roundedTax(tax: Gstr3bTaxHeads): Gstr3bTaxHeads {
  return {
    igst: r2(tax.igst),
    cgst: r2(tax.cgst),
    sgst: r2(tax.sgst),
    cess: r2(tax.cess),
  };
}

function addTax(a: Gstr3bTaxHeads, b: Gstr3bTaxHeads): Gstr3bTaxHeads {
  return roundedTax({
    igst: a.igst + b.igst,
    cgst: a.cgst + b.cgst,
    sgst: a.sgst + b.sgst,
    cess: a.cess + b.cess,
  });
}

function subtractTax(a: Gstr3bTaxHeads, b: Gstr3bTaxHeads): Gstr3bTaxHeads {
  return roundedTax({
    igst: a.igst - b.igst,
    cgst: a.cgst - b.cgst,
    sgst: a.sgst - b.sgst,
    cess: a.cess - b.cess,
  });
}

function sumTax(rows: (Gstr3bTaxHeads | undefined)[]): Gstr3bTaxHeads {
  let acc = zero();
  for (const row of rows) if (row) acc = addTax(acc, row);
  return acc;
}

function totalTax(tax: Gstr3bTaxHeads): number {
  return r2(tax.igst + tax.cgst + tax.sgst + tax.cess);
}

function taxEquals(a: Gstr3bTaxHeads, b: Gstr3bTaxHeads): boolean {
  return HEADS.every((head) => a[head] === b[head]);
}

const inPeriod = (line: { date: string }, query: ComposeGstr3bReportOptions): boolean =>
  trim(line.date) >= query.from && trim(line.date) <= query.to;

const isFuel = (line: Gstr1SourceLine): boolean =>
  trim(line.productType).toUpperCase() === 'FUEL' || trim(line.saleType).toLowerCase() === 'fuel';
const isB2b = (line: Gstr1SourceLine): boolean => trim(line.customerGstin) !== '';

function sumOutputSource(rows: SourceLine[]): Gstr3bOutputSource {
  let taxable = 0;
  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  let cess = 0;
  for (const row of rows) {
    taxable = r2(taxable + r2(row.taxable));
    cgst = r2(cgst + r2(row.cgst));
    sgst = r2(sgst + r2(row.sgst));
    igst = r2(igst + r2(row.igst));
    cess = r2(cess + r2(row.cess));
  }
  return {
    label: '',
    gstr1Table: '',
    taxable,
    cgst,
    sgst,
    igst,
    cess,
    totalTax: r2(cgst + sgst + igst + cess),
  };
}

function outputSource(
  lines: SourceLine[],
  label: string,
  gstr1Table: string,
): Gstr3bOutputSource | null {
  if (lines.length === 0) return null;
  return { ...sumOutputSource(lines), label, gstr1Table };
}

function outputSources(
  source: Gstr1Source,
  query: ComposeGstr3bReportOptions,
): Gstr3bOutputSource[] {
  const saleLines = source.lines.filter(
    (line) =>
      inPeriod(line, query) && trim(line.taxCategory).toUpperCase() === 'GST' && !isFuel(line),
  );
  const b2b = saleLines.filter(isB2b);
  const b2csProduct = saleLines.filter((line) => !isB2b(line) && num(line.igst) === 0);
  const income = (source.incomeLines ?? []).filter(
    (line) =>
      inPeriod(line, query) &&
      trim(line.taxCategory).toUpperCase() === 'GST' &&
      num(line.igst) === 0,
  );

  return [
    outputSource(b2b, 'Billed Sales invoiced to GSTIN customers', '4A (B2B)'),
    outputSource(b2csProduct, 'Other Product Sales (billed and handover)', '7 (B2CS)'),
    outputSource(income, 'Income with GST (scrap, rent)', '7 (B2CS)'),
  ].filter((row): row is Gstr3bOutputSource => row !== null);
}

function itcTotals(itcSources: Gstr3bItcSource[]): Gstr3bTaxHeads {
  let acc = zero();
  for (const source of itcSources) {
    acc = addTax(acc, {
      igst: r2(source.igst ?? 0),
      cgst: r2(source.cgst),
      sgst: r2(source.sgst),
      cess: r2(source.cess ?? 0),
    });
  }
  return acc;
}

function sumItcRows(rows: Gstr3bItcRow[]): Gstr3bTaxHeads {
  return sumTax(rows.map((row) => row.tax));
}

function paymentLines(payable: Gstr3bTaxHeads, itc: Gstr3bTaxHeads): Gstr3bPaymentLine[] {
  return HEADS.map((head) => {
    const used = r2(Math.min(payable[head], itc[head]));
    return {
      head,
      payable: r2(payable[head]),
      itc: used,
      cash: r2(payable[head] - used),
      carried: r2(itc[head] - used),
    };
  });
}

function paymentTotals(payment: Gstr3bPaymentLine[]): Gstr3bPaymentTotals {
  return payment.reduce<Gstr3bPaymentTotals>(
    (acc, row) => ({
      payable: r2(acc.payable + row.payable),
      itc: r2(acc.itc + row.itc),
      cash: r2(acc.cash + row.cash),
      carried: r2(acc.carried + row.carried),
    }),
    { payable: 0, itc: 0, cash: 0, carried: 0 },
  );
}

function outputSourceTotals(sources: Gstr3bOutputSource[]): Gstr3bOutputSourceTotals {
  return sources.reduce<Gstr3bOutputSourceTotals>(
    (acc, row) => ({
      taxable: r2(acc.taxable + row.taxable),
      cgst: r2(acc.cgst + row.cgst),
      sgst: r2(acc.sgst + row.sgst),
      igst: r2(acc.igst + (row.igst ?? 0)),
      cess: r2(acc.cess + (row.cess ?? 0)),
      totalTax: r2(acc.totalTax + row.totalTax),
    }),
    { taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, totalTax: 0 },
  );
}

function itcSourceTotals(sources: Gstr3bItcSource[]): Gstr3bItcSourceTotals {
  return sources.reduce<Gstr3bItcSourceTotals>(
    (acc, row) => ({
      taxable: r2(acc.taxable + row.taxable),
      cgst: r2(acc.cgst + row.cgst),
      sgst: r2(acc.sgst + row.sgst),
      igst: r2(acc.igst + (row.igst ?? 0)),
      cess: r2(acc.cess + (row.cess ?? 0)),
    }),
    { taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0 },
  );
}

function outputSourcesReconciliation(
  outwardA: Gstr3bOutwardRow | undefined,
  sources: Gstr3bOutputSource[],
): boolean {
  const payable = outwardA?.tax ?? zero();
  const payableTaxable = r2(outwardA?.taxable ?? 0);
  const sourceTotals = outputSourceTotals(sources);

  return (
    payableTaxable === sourceTotals.taxable &&
    payable.igst === sourceTotals.igst &&
    payable.cgst === sourceTotals.cgst &&
    payable.sgst === sourceTotals.sgst &&
    payable.cess === sourceTotals.cess
  );
}

/** Compose GSTR-3B from frozen GSTR-1 source + GST product Purchases. Fuel is 3.1(e), not GST. */
export function composeGstr3bReport(
  source: Gstr1Source,
  itcSources: Gstr3bItcSource[],
  query: ComposeGstr3bReportOptions,
  generatedAt: string,
): Gstr3bReport {
  const gstr1 = composeGstr1Report(source, query, generatedAt);
  const gstr1Taxable = r2(gstr1.totals.all.taxable);
  const gstr1Tax: Gstr3bTaxHeads = roundedTax({
    igst: gstr1.totals.all.igst,
    cgst: gstr1.totals.all.cgst,
    sgst: gstr1.totals.all.sgst,
    cess: gstr1.totals.all.cess,
  });

  const outward: Gstr3bOutwardRow[] = [
    {
      code: 'a',
      label: 'Outward taxable supplies (other than zero, nil rated, exempted)',
      detail: 'Product Sales + Income with GST',
      taxable: gstr1Taxable,
      tax: roundedTax(gstr1Tax),
    },
    { code: 'b', label: 'Outward taxable supplies (zero rated)', taxable: 0, tax: zero() },
    { code: 'c', label: 'Other outward supplies (nil rated, exempted)', taxable: 0, tax: zero() },
    {
      code: 'd',
      label: 'Inward supplies (liable to reverse charge) — not supported yet',
      unsupported: true,
    },
    {
      code: 'e',
      label: 'Non-GST outward supplies — fuel (VAT)',
      detail: 'Petrol, Diesel, XP95 from nozzle readings, VAT inclusive',
      taxable: r2(gstr1.fuelExcluded),
    },
  ];

  const periodItcSources = itcSources.filter((row) => inPeriod(row, query));
  const itcAvailable: Gstr3bItcRow[] = [
    {
      code: '(1)–(4)',
      label: 'Imports, reverse charge, ISD — not supported yet',
      unsupported: true,
    },
    { code: '(5)', label: 'All other ITC — product Purchases', tax: itcTotals(periodItcSources) },
  ];
  const itcReversed: Gstr3bItcRow[] = [
    { code: '(1)', label: 'As per rules 38, 42 & 43 and section 17(5)', tax: zero() },
    { code: '(2)', label: 'Others', tax: zero() },
  ];
  const itcAvailableTax = sumItcRows(itcAvailable);
  const itcReversedTax = sumItcRows(itcReversed);
  const itcNet = subtractTax(itcAvailableTax, itcReversedTax);
  const payable = roundedTax(gstr1Tax);
  const payment = paymentLines(payable, itcNet);
  const paymentTotalsValue = paymentTotals(payment);
  const gstr1Tables = [...gstr1.b2b, ...gstr1.b2cs];
  const gstr1TableTax = sumTax(gstr1Tables);
  const gstr1TableTaxable = gstr1Tables.reduce((sum, row) => r2(sum + r2(row.taxable)), 0);
  const itcReconciles = HEADS.every((head) => {
    const line = payment.find((row) => row.head === head);
    if (!line) return false;
    return (
      line.payable === r2(line.itc + line.cash) && itcNet[head] === r2(line.itc + line.carried)
    );
  });
  const outwardA = outward.find((row) => row.code === 'a');
  const outwardE = outward.find((row) => row.code === 'e');
  const sourceBreakdown = outputSources(source, query);
  const normalizedItcSources = periodItcSources
    .map((sourceRow) => ({
      date: trim(sourceRow.date),
      supplier: trim(sourceRow.supplier),
      gstin: trim(sourceRow.gstin),
      invoiceNo: trim(sourceRow.invoiceNo),
      taxable: r2(sourceRow.taxable),
      cgst: r2(sourceRow.cgst),
      sgst: r2(sourceRow.sgst),
      ...(sourceRow.igst !== undefined ? { igst: r2(sourceRow.igst) } : {}),
      ...(sourceRow.cess !== undefined ? { cess: r2(sourceRow.cess) } : {}),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.invoiceNo.localeCompare(b.invoiceNo));

  const data: Gstr3bData = {
    filters: gstr1.filters,
    outward,
    gstr1: { taxable: gstr1Taxable, tax: gstr1Tax },
    itcAvailable,
    itcReversed,
    itcSources: normalizedItcSources,
    outputSources: sourceBreakdown,
    outputSourceTotals: outputSourceTotals(sourceBreakdown),
    itcSourceTotals: itcSourceTotals(periodItcSources),
    itcNet,
    payment,
    paymentTotals: paymentTotalsValue,
    kpis: {
      outputGst: totalTax(payable),
      netItc: totalTax(itcNet),
      payableInCash: paymentTotalsValue.cash,
      nonGstFuel: r2(outwardE?.taxable ?? 0),
    },
    reconciliation: {
      gstr1Agrees: gstr1Taxable === gstr1TableTaxable && taxEquals(gstr1Tax, gstr1TableTax),
      outputSourcesAgree: outputSourcesReconciliation(outwardA, sourceBreakdown),
      itcReconciles,
    },
  };

  return {
    stationId: query.stationId,
    from: query.from,
    to: query.to,
    generatedAt,
    ...data,
  };
}
