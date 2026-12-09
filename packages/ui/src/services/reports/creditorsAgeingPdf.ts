import React from 'react';
import type { CreditorsAgeingReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { letterheadFromStation } from './letterhead.js';
import type { CreditorsAgeingData } from './creditorsAgeingDoc.js';

export const creditorsAgeingFileName = (report: CreditorsAgeingReport): string =>
  `Sundry_Creditors_Ageing_${report.asOf}`;

export async function generateCreditorsAgeingPdf(
  station: { name?: string; settings?: unknown } | null,
  report: CreditorsAgeingReport,
  filters: { supplier: string; purchaseType: string; bucket: string },
  output: PdfOutput = 'save',
): Promise<void> {
  const data: CreditorsAgeingData = {
    asOf: report.asOf,
    monthLabel: report.asOf.slice(0, 7),
    movement: report.movement.map((m) => ({
      supplier: m.supplier,
      opening: m.opening,
      purchases: m.purchases,
      payments: m.payments,
    })),
    filters,
    lines: report.rows.map((row) => ({
      supplier: row.supplierName,
      gstin: '',
      balance: row.balance,
      buckets: {
        '0–30': row.ageing.d0_30,
        '31–60': row.ageing.d31_60,
        '61–90': row.ageing.d61_90,
        '90+': row.ageing.d90_plus,
      },
      oldestUnpaid: row.bills.length ? row.bills.map((b) => b.billDate).sort()[0] : null,
    })),
    detail: report.rows.map((row) => ({
      supplier: row.supplierName,
      creditDays: row.creditDays,
      advance: row.advance,
      bills: row.bills.map((bill) => ({
        date: bill.billDate,
        billNo: bill.reference ?? bill.billId,
        kind: 'Product' as const,
        amount: bill.openAmount,
        paid: 0,
        balance: bill.openAmount,
        days: Math.max(
          0,
          Math.round((Date.parse(report.asOf) - Date.parse(bill.billDate)) / 86400000),
        ),
        bucket:
          bill.bucket === '0-30'
            ? '0–30'
            : bill.bucket === '31-60'
              ? '31–60'
              : bill.bucket === '61-90'
                ? '61–90'
                : '90+',
      })),
    })),
    due: report.due.map((window) => ({
      label: window.label,
      bills: window.bills,
      amount: window.amount,
    })),
  };
  const doc = await import('./creditorsAgeingDoc.js');
  await outputReactPdf(
    React.createElement(doc.CreditorsAgeingDoc, {
      data,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        generatedLabel: new Date().toLocaleString('en-IN'),
      },
    }),
    creditorsAgeingFileName(report),
    output,
  );
}
