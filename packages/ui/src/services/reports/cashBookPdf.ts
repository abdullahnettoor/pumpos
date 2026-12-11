import React from 'react';
import type { CashBookReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';
import { paperFromStation } from './reportConfig.js';
import type { ReportDocContext } from './reportDocKit.js';

export const cashBookFileName = (report: Pick<CashBookReport, 'from' | 'to'>) =>
  `Cash_Book_${report.from}_${report.to}`;

export async function generateCashBookPdf(
  station: { name?: string; settings?: unknown } | null,
  report: CashBookReport,
  output: PdfOutput = 'save',
): Promise<void> {
  const { CashBookDoc } = await import('./cashBookDoc.js');
  const ctx: ReportDocContext = {
    stationName: station?.name,
    letterhead: letterheadFromStation(station),
    paper: paperFromStation(station),
    showLogo: showLogoFromStation(station),
    generatedAt: report.generatedAt,
  };
  await outputReactPdf(
    React.createElement(CashBookDoc, { report, ctx }),
    cashBookFileName(report),
    output,
  );
}
