import React from 'react';
import type { DailyDebtorsPayablesReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';
import { paperFromStation } from './reportConfig.js';

export const dailyDebtorsPayablesFileName = (report: DailyDebtorsPayablesReport): string =>
  `Daily_Debtors_Payables_${report.from}_${report.to}`;

export async function generateDailyDebtorsPayablesPdf(
  station: { name?: string; settings?: unknown } | null,
  report: DailyDebtorsPayablesReport,
  filters: { period: string; customer: string; supplier: string },
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./dailyDebtorsPayablesDoc.js');
  await outputReactPdf(
    React.createElement(doc.DailyDebtorsPayablesDoc, {
      report,
      filters,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        paper: paperFromStation(station),
        showLogo: showLogoFromStation(station),
        generatedAt: new Date().toISOString(),
      },
    }),
    dailyDebtorsPayablesFileName(report),
    output,
  );
}
