import React from 'react';
import type { CreditorsAgeingReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';
import { paperFromStation } from './reportConfig.js';

export const creditorsAgeingFileName = (report: CreditorsAgeingReport): string =>
  `Sundry_Creditors_Ageing_${report.asOf}`;

export async function generateCreditorsAgeingPdf(
  station: { name?: string; settings?: unknown } | null,
  report: CreditorsAgeingReport,
  filters: { supplier: string; bucket: string },
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./creditorsAgeingDoc.js');
  await outputReactPdf(
    React.createElement(doc.CreditorsAgeingDoc, {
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
    creditorsAgeingFileName(report),
    output,
  );
}
