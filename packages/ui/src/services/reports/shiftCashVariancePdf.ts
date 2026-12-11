import React from 'react';
import type { ShiftCashVarianceReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';
import { paperFromStation } from './reportConfig.js';
import type { ShiftCashVarianceDocFilters } from './shiftCashVarianceDoc.js';

export const shiftCashVarianceFileName = (
  report: Pick<ShiftCashVarianceReport, 'from' | 'to'>,
): string => `Shift_Cash_Variance_${report.from}_${report.to}`;

export async function generateShiftCashVariancePdf(
  station: { name?: string; settings?: unknown } | null,
  report: ShiftCashVarianceReport,
  filters: ShiftCashVarianceDocFilters,
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./shiftCashVarianceDoc.js');
  await outputReactPdf(
    React.createElement(doc.ShiftCashVarianceDoc, {
      report,
      filters,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        paper: paperFromStation(station),
        showLogo: showLogoFromStation(station),
        generatedAt: report.generatedAt,
      },
    }),
    shiftCashVarianceFileName(report),
    output,
  );
}
