import React from 'react';
import type { ExpenseReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { paperFromStation } from './reportConfig.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';

/** `Expense_Report_2026-12-01_2026-12-31` (`.pdf` is added on save). */
export const expenseReportFileName = (report: Pick<ExpenseReport, 'from' | 'to'>): string =>
  `Expense_Report_${report.from}_${report.to}`;

/** Expense Report PDF from the shared core read model; lazy-loads @react-pdf/renderer. */
export async function generateExpenseReportPdf(
  station: { name?: string; settings?: unknown } | null,
  report: ExpenseReport,
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./expenseReportDoc.js');
  await outputReactPdf(
    React.createElement(doc.ExpenseReportDoc, {
      data: report,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        paper: paperFromStation(station),
        showLogo: showLogoFromStation(station),
        generatedAt: report.generatedAt,
      },
    }),
    expenseReportFileName(report),
    output,
  );
}
