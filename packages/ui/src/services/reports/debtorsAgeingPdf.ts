import React from 'react';
import type { DebtorsAgeingReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { letterheadFromStation } from './letterhead.js';
import type { DebtorsAgeingData } from './debtorsAgeingDoc.js';

export const debtorsAgeingFileName = (report: DebtorsAgeingReport): string =>
  `Sundry_Debtors_Ageing_${report.asOf}`;

export async function generateDebtorsAgeingPdf(
  station: { name?: string; settings?: unknown } | null,
  report: DebtorsAgeingReport,
  filters: { customer: string; customerType: string; bucket: string; overLimitOnly: string },
  output: PdfOutput = 'save',
): Promise<void> {
  const data: DebtorsAgeingData = {
    asOf: report.asOf,
    filters,
    lines: report.rows.map((row) => ({
      customer: row.customerName,
      phone: '',
      type: row.customerType,
      limit: row.creditLimit,
      balance: row.balance,
      buckets: {
        '0–30': row.ageing.d0_30,
        '31–60': row.ageing.d31_60,
        '61–90': row.ageing.d61_90,
        '90+': row.ageing.d90_plus,
      },
    })),
    detail: report.rows.map((row) => ({
      customer: row.customerName,
      type: row.customerType,
      creditDays: row.creditDays ?? 0,
      bills: row.bills.map((bill) => ({
        date: bill.billDate,
        docNo: bill.reference ?? bill.billId,
        vehicle: '',
        amount: bill.openAmount,
        received: 0,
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
  const doc = await import('./debtorsAgeingDoc.js');
  await outputReactPdf(
    React.createElement(doc.DebtorsAgeingDoc, {
      data,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        generatedLabel: new Date().toLocaleString('en-IN'),
      },
    }),
    debtorsAgeingFileName(report),
    output,
  );
}
