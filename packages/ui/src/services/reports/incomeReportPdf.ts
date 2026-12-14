import React from 'react';
import type { IncomeReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { paperFromStation } from './reportConfig.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';

/** `Income_Report_2026-12-01_2026-12-31` (`.pdf` is added on save). */
export const incomeReportFileName = (report: Pick<IncomeReport, 'from' | 'to'>): string =>
  `Income_Report_${report.from}_${report.to}`;

/** Income Report PDF from the shared core read model; lazy-loads @react-pdf/renderer. */
export async function generateIncomeReportPdf(
  station: { name?: string; settings?: unknown } | null,
  report: IncomeReport,
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./incomeReportDoc.js');
  await outputReactPdf(
    React.createElement(doc.IncomeReportDoc, {
      data: report,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        paper: paperFromStation(station),
        showLogo: showLogoFromStation(station),
        generatedAt: report.generatedAt,
      },
    }),
    incomeReportFileName(report),
    output,
  );
}
