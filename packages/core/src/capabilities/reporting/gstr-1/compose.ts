import { round2 } from '@pump/shared';
import type {
  Gstr1B2bRow,
  Gstr1B2csRow,
  Gstr1DocRow,
  Gstr1HsnRow,
  Gstr1Report,
  Gstr1TaxSplit,
} from '@pump/shared';
import type { Gstr1Source, Gstr1SourceLine } from './ports.js';

export interface ComposeGstr1ReportOptions {
  stationId: string;
  from: string;
  to: string;
  period: string;
}

const n = (value: unknown): number => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const trim = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const splitOf = (line: Gstr1SourceLine): Gstr1TaxSplit => ({
  taxable: round2(n(line.taxable)),
  igst: round2(n(line.igst)),
  cgst: round2(n(line.cgst)),
  sgst: round2(n(line.sgst)),
  cess: round2(n(line.cess)),
});

const emptySplit = (): Gstr1TaxSplit => ({ taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 });

const addTo = (target: Gstr1TaxSplit, line: Gstr1SourceLine): void => {
  const split = splitOf(line);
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

const lineValue = (line: Gstr1SourceLine): number => {
  const taxable = n(line.taxable);
  const tax = n(line.cgst) + n(line.sgst) + n(line.igst) + n(line.cess);
  const fallback = taxable + tax;
  const value = n(line.lineTotal) || fallback;
  return round2(value);
};

const sourceName = (line: Gstr1SourceLine): string => trim(line.productName) || 'Product';
const sourceDate = (line: Gstr1SourceLine): string => trim(line.date);
const documentKey = (line: Gstr1SourceLine): string =>
  trim(line.documentNumber) || trim(line.saleId) || `${sourceDate(line)}|${sourceName(line)}`;

const rateOf = (line: Gstr1SourceLine): number => round2(n(line.gstRate));
const quantityOf = (line: Gstr1SourceLine): number => round2(n(line.quantity));
const hsnOf = (line: Gstr1SourceLine): string => trim(line.hsnCode);
const placeOfSupplyOf = (line: Gstr1SourceLine): string => trim(line.placeOfSupply);
const isB2b = (line: Gstr1SourceLine): boolean => trim(line.customerGstin) !== '';

interface B2bGroup extends Gstr1B2bRow {
  itemQty: Map<string, number>;
}

function b2bRows(lines: Gstr1SourceLine[]): Gstr1B2bRow[] {
  const groups = new Map<string, B2bGroup>();
  const sorted = [...lines].sort(
    (a, b) =>
      sourceDate(a).localeCompare(sourceDate(b)) || documentKey(a).localeCompare(documentKey(b)),
  );
  for (const line of sorted) {
    const invoiceNo = trim(line.documentNumber) || trim(line.saleId);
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
    addTo(group, line);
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

function b2csRows(lines: Gstr1SourceLine[]): Gstr1B2csRow[] {
  const groups = new Map<string, Gstr1B2csRow>();
  for (const line of lines) {
    const placeOfSupply = placeOfSupplyOf(line);
    const rate = rateOf(line);
    const key = `${placeOfSupply}|${rate}`;
    let group = groups.get(key);
    if (!group) {
      group = { placeOfSupply, rate, ...emptySplit() };
      groups.set(key, group);
    }
    addTo(group, line);
  }
  return [...groups.values()]
    .map(roundedSplitPreservingKeys)
    .sort((a, b) => a.placeOfSupply.localeCompare(b.placeOfSupply) || a.rate - b.rate);
}

function roundedSplitPreservingKeys(group: Gstr1B2csRow): Gstr1B2csRow {
  return { ...group, ...roundedSplit(group) };
}

function hsnRows(lines: Gstr1SourceLine[], b2b: Set<Gstr1SourceLine>): Gstr1HsnRow[] {
  const groups = new Map<string, Gstr1HsnRow>();
  for (const line of lines) {
    const tab = b2b.has(line) ? 'B2B' : 'B2C';
    const hsn = hsnOf(line);
    const rate = rateOf(line);
    const key = `${tab}|${hsn}|${rate}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        tab,
        hsn,
        description: trim(line.description) || sourceName(line),
        uqc: trim(line.uqc) || trim(line.productUnit) || 'NOS',
        qty: 0,
        rate,
        ...emptySplit(),
      };
      groups.set(key, group);
    }
    addTo(group, line);
    group.qty += quantityOf(line);
  }
  return [...groups.values()]
    .map((group) => ({ ...group, ...roundedSplit(group), qty: round2(group.qty) }))
    .sort(
      (a, b) =>
        a.tab.localeCompare(b.tab) ||
        a.hsn.localeCompare(b.hsn) ||
        a.rate - b.rate ||
        a.description.localeCompare(b.description),
    );
}

interface InternalDoc extends Gstr1DocRow {
  documentNumber: string;
  createdAt: string;
}

function docRows(lines: Gstr1SourceLine[]): Gstr1DocRow[] {
  const documents = new Map<string, InternalDoc>();
  for (const line of lines) {
    const key = documentKey(line);
    let doc = documents.get(key);
    if (!doc) {
      doc = {
        documentNumber: trim(line.documentNumber) || key,
        createdAt: trim(line.createdAt),
        nature: 'Invoices for outward supply',
        from: '',
        to: '',
        total: 0,
        cancelled: 0,
      };
      documents.set(key, doc);
    }
  }
  const issued = [...documents.values()].sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) || a.documentNumber.localeCompare(b.documentNumber),
  );
  const total = issued.length;
  const serialSorted = [...issued].sort((a, b) => a.documentNumber.localeCompare(b.documentNumber));
  const first = serialSorted[0]?.documentNumber ?? '';
  const last = serialSorted[serialSorted.length - 1]?.documentNumber ?? '';
  return [
    {
      nature: 'Invoices for outward supply',
      from: first,
      to: last,
      total,
      // PumpOS has no cancelled-sale record; no cancelled documents are invented.
      cancelled: 0,
      // Keep output shape exactly Gstr1DocRow.
    } satisfies Gstr1DocRow,
  ].filter(() => total > 0);
}

/** Compose a GSTR-1 first-version report from frozen GST sale lines. Fuel is never accepted. */
export function composeGstr1Report(
  source: Gstr1Source,
  query: ComposeGstr1ReportOptions,
  generatedAt: string,
): Gstr1Report {
  const inPeriod = source.lines.filter(
    (line) => sourceDate(line) >= query.from && sourceDate(line) <= query.to,
  );
  const eligible = inPeriod.filter(
    (line) =>
      trim(line.taxCategory).toUpperCase() === 'GST' &&
      trim(line.productType).toUpperCase() !== 'FUEL' &&
      trim(line.saleType).toLowerCase() !== 'fuel',
  );

  const b2bSource = eligible.filter(isB2b);
  const b2bSet = new Set(b2bSource);
  const nonB2b = eligible.filter((line) => !isB2b(line));
  // First version: B2C small only. Unregistered inter-state supplies are B2C large and not claimed.
  const b2csSource = nonB2b.filter((line) => n(line.igst) === 0);
  const includedSource = [...b2bSource, ...b2csSource];

  const b2b = b2bRows(b2bSource);
  const b2cs = b2csRows(b2csSource);
  const hsn = hsnRows(includedSource, b2bSet);

  const includedSplit = includedSource.reduce((acc, line) => {
    addTo(acc, line);
    return acc;
  }, emptySplit());
  const b2bSplit = b2bSource.reduce((acc, line) => {
    addTo(acc, line);
    return acc;
  }, emptySplit());
  const includedTax = totalTax(includedSplit);
  const b2bTax = totalTax(b2bSplit);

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
    b2csBuildUp:
      includedSource.length > 0
        ? [
            {
              label: 'Product Sales, GST',
              taxable: round2(includedSplit.taxable),
              tax: includedTax,
              sign: 1,
            },
            {
              label: 'less: invoiced to GSTIN customers (4A)',
              taxable: round2(b2bSplit.taxable),
              tax: b2bTax,
              sign: -1,
            },
          ]
        : [],
    hsn,
    docs: docRows(includedSource),
  };
}
