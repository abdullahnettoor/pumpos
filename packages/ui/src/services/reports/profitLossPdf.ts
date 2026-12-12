import React from 'react';
import type { ProfitLossStatementReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { paperFromStation } from './reportConfig.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';

/** `Profit_and_Loss_2026-10-01_2026-10-31` (`.pdf` is added on save). */
export const profitLossFileName = (
  report: Pick<ProfitLossStatementReport, 'from' | 'to'>,
): string => `Profit_and_Loss_${report.from}_${report.to}`;

/** Profit & Loss PDF from the shared core read model; lazy-loads @react-pdf/renderer. */
export async function generateProfitLossPdf(
  station: { name?: string; settings?: unknown } | null,
  report: ProfitLossStatementReport,
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./profitLossDoc.js');
  await outputReactPdf(
    React.createElement(doc.ProfitLossDoc, {
      data: report,
      ctx: {
        stationName: station?.name ?? report.stationName,
        letterhead: letterheadFromStation(station),
        paper: paperFromStation(station),
        showLogo: showLogoFromStation(station),
        generatedAt: report.generatedAt,
      },
    }),
    profitLossFileName(report),
    output,
  );
}
