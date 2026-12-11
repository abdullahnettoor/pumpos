import React from 'react';
import type { LedgerReportData } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';
import { paperFromStation } from './reportConfig.js';
import type { ReportDocContext } from './reportDocKit.js';

export const ledgerReportFileName = (report: Pick<LedgerReportData, 'from' | 'to'>): string =>
  `Ledger_Report_${report.from ?? ''}_${report.to ?? ''}`;

/** Approved Ledger Report PDF; lazily loads `@react-pdf/renderer`. */
export async function generateLedgerReportPdf(
  station: { name?: string; settings?: unknown } | null,
  report: LedgerReportData,
  output: PdfOutput = 'save',
): Promise<void> {
  const { LedgerReportDoc } = await import('./ledgerReportDoc.js');
  const ctx: ReportDocContext = {
    stationName: station?.name,
    letterhead: letterheadFromStation(station),
    paper: paperFromStation(station),
    showLogo: showLogoFromStation(station),
    generatedAt: report.generatedAt ?? new Date().toISOString(),
  };
  await outputReactPdf(
    React.createElement(LedgerReportDoc, { data: report, ctx }),
    ledgerReportFileName(report),
    output,
  );
}
