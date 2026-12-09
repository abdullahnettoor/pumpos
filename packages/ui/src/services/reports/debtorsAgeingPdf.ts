import React from 'react';
import type { DebtorsAgeingReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';
import { paperFromStation } from './reportConfig.js';

export const debtorsAgeingFileName = (report: DebtorsAgeingReport): string =>
  `Sundry_Debtors_Ageing_${report.asOf}`;

export async function generateDebtorsAgeingPdf(
  station: { name?: string; settings?: unknown } | null,
  report: DebtorsAgeingReport,
  filters: { customer: string; customerType: string; bucket: string; overLimitOnly: string },
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./debtorsAgeingDoc.js');
  await outputReactPdf(
    React.createElement(doc.DebtorsAgeingDoc, {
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
    debtorsAgeingFileName(report),
    output,
  );
}
