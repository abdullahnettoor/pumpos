import { num, round2 } from '@pump/shared';
import type {
  Gstr1B2bRow,
  Gstr1B2csBuildUp,
  Gstr1B2csRow,
  Gstr1DocRow,
  Gstr1HsnRow,
  Gstr1Report,
  Gstr1TaxSplit,
  Gstr1TaxTotals,
} from '@pump/shared';
import type { Gstr1IncomeLine, Gstr1Source, Gstr1SourceLine } from './ports.js';

export interface ComposeGstr1ReportOptions {
  stationId: string;
  from: string;
  to: string;
  period: string;
}

const trim = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const splitOf = (line: {
  taxable: number;
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
}): Gstr1TaxSplit => ({
  taxable: round2(num(line.taxable)),
  igst: round2(num(line.igst)),
  cgst: round2(num(line.cgst)),
  sgst: round2(num(line.sgst)),
  cess: round2(num(line.cess)),
});

const emptySplit = (): Gstr1TaxSplit => ({ taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 });

const addSplit = (target: Gstr1TaxSplit, split: Gstr1TaxSplit): void => {
  target.taxable += split.taxable;
  target.igst += split.igst;
  target.cgst += split.cgst;
  target.sgst += split.sgst;
  target.cess += split.cess;
};

const roundedSplit = (split: Gstr1TaxSplit): Gstr1TaxSplit => ({
  taxable: round2(split.taxable),
  igst: round2(split.igst),
  cgst: round2(split.cgst),
  sgst: round2(split.sgst),
  cess: round2(split.cess),
});

const totalTax = (split: Gstr1TaxSplit): number =>
  round2(split.igst + split.cgst + split.sgst + split.cess);

const toTaxTotals = (rows: Gstr1TaxSplit[]): Gstr1TaxTotals => {
  const acc = emptySplit();
  for (const row of rows) addSplit(acc, row);
  const split = roundedSplit(acc);
  return { ...split, totalTax: totalTax(split) };
};

const lineValue = (line: Gstr1SourceLine): number => {
  const taxable = num(line.taxable);
  const tax = num(line.cgst) + num(line.sgst) + num(line.igst) + num(line.cess);
  const fallback = taxable + tax;
  const value = num(line.lineTotal) || fallback;
  return round2(value);
};

const sourceName = (line: Gstr1SourceLine): string => trim(line.productName) || 'Product';
const sourceDate = (line: { date: string }): string => trim(line.date);
const issuedDocNo = (line: Gstr1SourceLine): string =>
  trim(line.invoiceNumber) || trim(line.documentNumber) || trim(line.saleId);
const documentKey = (line: Gstr1SourceLine): string =>
  trim(line.saleId) || issuedDocNo(line) || `${sourceDate(line)}|${sourceName(line)}`;

const rateOf = (line: { gstRate: number }): number => round2(num(line.gstRate));
const quantityOf = (line: Gstr1SourceLine): number => round2(num(line.quantity));
const hsnOf = (line: { hsnCode?: string }): string => trim(line.hsnCode);
const placeOfSupplyOf = (line: { placeOfSupply?: string }): string => trim(line.placeOfSupply);
const isB2b = (line: Gstr1SourceLine): boolean => trim(line.customerGstin) !== '';
const isFuel = (line: Gstr1SourceLine): boolean =>
  trim(line.productType).toUpperCase() === 'FUEL' || trim(line.saleType).toLowerCase() === 'fuel';

interface B2bGroup extends Gstr1B2bRow {
  itemQty: Map<string, number>;
}

function b2bRows(lines: Gstr1SourceLine[]): Gstr1B2bRow[] {
  const groups = new Map<string, B2bGroup>();
  const sorted = [...lines].sort(
    (a, b) =>
      sourceDate(a).localeCompare(sourceDate(b)) || issuedDocNo(a).localeCompare(issuedDocNo(b)),
  );
  for (const line of sorted) {
    const invoiceNo = issuedDocNo(line);
    const rate = rateOf(line);
    const key = `${invoiceNo}|${rate}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        gstin: trim(line.customerGstin),
        name: trim(line.customerName) || 'Walk-in',
        invoiceNo,
        date: sourceDate(line),
        placeOfSupply: placeOfSupplyOf(line),
        rate,
        value: 0,
        items: '',
        ...emptySplit(),
        itemQty: new Map<string, number>(),
      };
      groups.set(key, group);
    }
    addSplit(group, splitOf(line));
    group.value += lineValue(line);
    const name = sourceName(line);
    group.itemQty.set(name, (group.itemQty.get(name) ?? 0) + quantityOf(line));
  }

  return [...groups.values()].map((group) => {
    const { itemQty, ...row } = group;
    const items = [...itemQty.entries()]
      .map(([name, qty]) => (qty ? `${name} × ${round2(qty)}` : name))
      .join(', ');
    const split = roundedSplit(row);
    return {
      ...row,
      ...split,
      value: round2(row.value),
      items,
    };
  });
}

function b2csRows(saleLines: Gstr1SourceLine[], incomeLines: Gstr1IncomeLine[]): Gstr1B2csRow[] {
  const groups = new Map<string, Gstr1B2csRow>();
  const addLine = (line: {
    placeOfSupply?: string;
    gstRate: number;
    taxable: number;
    igst: number;
    cgst: number;
    sgst: number;
    cess: number;
  }) => {
    const placeOfSupply = placeOfSupplyOf(line);
    const rate = rateOf(line);
    const key = `${placeOfSupply}|${rate}`;
    let group = groups.get(key);
    if (!group) {
      group = { placeOfSupply, rate, ...emptySplit() };
      groups.set(key, group);
    }
    addSplit(group, splitOf(line));
  };

  for (const line of saleLines) addLine(line);
  for (const line of incomeLines) addLine(line);

  return [...groups.values()]
    .map((group) => ({ ...group, ...roundedSplit(group) }))
    .sort((a, b) => a.placeOfSupply.localeCompare(b.placeOfSupply) || a.rate - b.rate);
}

function hsnRows(
  saleLines: Gstr1SourceLine[],
  b2b: Set<Gstr1SourceLine>,
  incomeLines: Gstr1IncomeLine[],
): Gstr1HsnRow[] {
  const groups = new Map<string, Omit<Gstr1HsnRow, 'totalTax'>>();

  for (const line of saleLines) {
    const tab = b2b.has(line) ? 'B2B' : 'B2C';
    const hsn = hsnOf(line);
    const uqc = trim(line.uqc) || trim(line.productUnit) || 'NOS';
    const rate = rateOf(line);
    const key = `${tab}|${hsn}|${uqc}|${rate}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        tab,
        hsn,
        description: trim(line.description) || sourceName(line),
        uqc,
        qty: 0,
        rate,
        ...emptySplit(),
      };
      groups.set(key, group);
    }
    addSplit(group, splitOf(line));
    group.qty += quantityOf(line);
  }

  for (const line of incomeLines) {
    const tab = 'B2C' as const;
    const hsn = hsnOf(line);
    const uqc = 'OTH';
    const rate = rateOf(line);
    const key = `${tab}|${hsn}|${uqc}|${rate}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        tab,
        hsn,
        description: trim(line.categoryName) || trim(line.description) || 'Taxable Income',
        uqc,
        qty: 0,
        rate,
        ...emptySplit(),
      };
      groups.set(key, group);
    }
    addSplit(group, splitOf(line));
  }

  return [...groups.values()]
    .map((group) => {
      const split = roundedSplit(group);
      return {
        ...group,
        ...split,
        qty: round2(group.qty),
        totalTax: totalTax(split),
      };
    })
    .sort(
      (a, b) =>
        a.tab.localeCompare(b.tab) ||
        a.hsn.localeCompare(b.hsn) ||
        a.uqc.localeCompare(b.uqc) ||
        a.rate - b.rate ||
        a.description.localeCompare(b.description),
    );
}

const seriesPrefixOf = (docNo: string): string => {
  const match = /^(.*?)(\d+)$/.exec(docNo);
  return match ? match[1] : docNo;
};

const compareSerial = (a: string, b: string): number => {
  const ma = /^(.*?)(\d+)$/.exec(a);
  const mb = /^(.*?)(\d+)$/.exec(b);
  if (ma && mb && ma[1] === mb[1]) {
    const diff = Number(ma[2]) - Number(mb[2]);
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b);
};

function docRows(lines: Gstr1SourceLine[]): Gstr1DocRow[] {
  const uniqueDocs = new Set<string>();
  for (const line of lines) {
    const docNo = issuedDocNo(line) || documentKey(line);
    uniqueDocs.add(docNo);
  }

  const bySeries = new Map<string, string[]>();
  for (const docNo of uniqueDocs) {
    const prefix = seriesPrefixOf(docNo);
    const list = bySeries.get(prefix);
    if (list) list.push(docNo);
    else bySeries.set(prefix, [docNo]);
  }

  const rows: Gstr1DocRow[] = [];
  for (const docs of bySeries.values()) {
    const sorted = [...docs].sort(compareSerial);
    const total = sorted.length;
    // PumpOS has no cancelled-sale record; no cancelled documents are invented.
    const cancelled = 0;
    rows.push({
      nature: 'Invoices for outward supply',
      from: sorted[0] ?? '',
      to: sorted[sorted.length - 1] ?? '',
      total,
      cancelled,
      netIssued: total - cancelled,
    });
  }

  return rows.sort((a, b) => compareSerial(a.from, b.from));
}

/** Compose a GSTR-1 first-version report from frozen GST sale & income lines. Fuel is excluded. */
export function composeGstr1Report(
  source: Gstr1Source,
  query: ComposeGstr1ReportOptions,
  generatedAt: string,
): Gstr1Report {
  const inPeriod = source.lines.filter(
    (line) => sourceDate(line) >= query.from && sourceDate(line) <= query.to,
  );
  const fuelExcluded =
    source.fuelExcluded !== undefined
      ? round2(num(source.fuelExcluded))
      : round2(inPeriod.filter(isFuel).reduce((acc, line) => acc + lineValue(line), 0));

  const eligibleSales = inPeriod.filter(
    (line) => trim(line.taxCategory).toUpperCase() === 'GST' && !isFuel(line),
  );
  const eligibleIncome = (source.incomeLines ?? []).filter(
    (line) =>
      sourceDate(line) >= query.from &&
      sourceDate(line) <= query.to &&
      trim(line.taxCategory).toUpperCase() === 'GST' &&
      num(line.igst) === 0,
  );

  const b2bSource = eligibleSales.filter(isB2b);
  const b2bSet = new Set(b2bSource);
  const nonB2bSales = eligibleSales.filter((line) => !isB2b(line));
  // First version: B2C small only. Unregistered inter-state supplies are B2C large and not claimed.
  const b2csSales = nonB2bSales.filter((line) => num(line.igst) === 0);
  const includedSales = [...b2bSource, ...b2csSales];

  const b2b = b2bRows(b2bSource);
  const b2cs = b2csRows(b2csSales, eligibleIncome);
  const hsn = hsnRows(includedSales, b2bSet, eligibleIncome);
  const docs = docRows(includedSales);

  const includedSalesSplit = includedSales.reduce((acc, line) => {
    addSplit(acc, splitOf(line));
    return acc;
  }, emptySplit());
  const b2bSplit = b2bSource.reduce((acc, line) => {
    addSplit(acc, splitOf(line));
    return acc;
  }, emptySplit());
  const incomeSplit = eligibleIncome.reduce((acc, line) => {
    addSplit(acc, splitOf(line));
    return acc;
  }, emptySplit());

  const b2csBuildUp: Gstr1B2csBuildUp[] = [];
  if (includedSales.length > 0) {
    b2csBuildUp.push({
      label: 'Product Sales, GST',
      taxable: round2(includedSalesSplit.taxable),
      tax: totalTax(includedSalesSplit),
      sign: 1,
    });
  }
  if (b2bSource.length > 0) {
    b2csBuildUp.push({
      label: 'less: invoiced to GSTIN customers (4A)',
      taxable: round2(b2bSplit.taxable),
      tax: totalTax(b2bSplit),
      sign: -1,
    });
  }
  if (eligibleIncome.length > 0) {
    b2csBuildUp.push({
      label: 'Taxable Income, GST',
      taxable: round2(incomeSplit.taxable),
      tax: totalTax(incomeSplit),
      sign: 1,
    });
  }

  const b2bTotals = toTaxTotals(b2b);
  const b2csTotals = toTaxTotals(b2cs);
  const allTotals = toTaxTotals([...b2b, ...b2cs]);
  const hsnTotals = toTaxTotals(hsn);
  const hsnB2bTotals = toTaxTotals(hsn.filter((r) => r.tab === 'B2B'));
  const hsnB2cTotals = toTaxTotals(hsn.filter((r) => r.tab === 'B2C'));

  return {
    stationId: query.stationId,
    from: query.from,
    to: query.to,
    generatedAt,
    filters: {
      period: query.period,
      gstin: trim(source.stationGstin),
      station: trim(source.stationName) || 'Station',
    },
    b2b,
    b2cs,
    b2csBuildUp,
    hsn,
    docs,
    fuelExcluded,
    totals: {
      all: allTotals,
      b2b: {
        ...b2bTotals,
        value: round2(b2b.reduce((acc, row) => acc + row.value, 0)),
        invoiceCount: new Set(b2b.map((row) => row.invoiceNo)).size,
      },
      b2cs: b2csTotals,
      b2csBuildUp: {
        taxable: round2(b2csBuildUp.reduce((acc, row) => acc + row.sign * row.taxable, 0)),
        tax: round2(b2csBuildUp.reduce((acc, row) => acc + row.sign * row.tax, 0)),
      },
      hsn: hsnTotals,
      hsnByTab: {
        B2B: hsnB2bTotals,
        B2C: hsnB2cTotals,
      },
    },
  };
}
