import React from 'react';
import type { StockStatementReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { paperFromStation } from './reportConfig.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';
import type { StockStatementFilterLabels } from './stockStatementDoc.js';

/** `Stock_Statement_2026-10-01_2026-10-31` (`.pdf` is added on save). */
export const stockStatementFileName = (report: Pick<StockStatementReport, 'from' | 'to'>): string =>
  `Stock_Statement_${report.from}_${report.to}`;

/**
 * Stock Statement (period) PDF, saved or printed through the pluggable PDF route.
 * Imports `@react-pdf/renderer` lazily so it stays out of the main bundle.
 */
export async function generateStockStatementPdf(
  station: { name?: string; settings?: unknown } | null,
  report: StockStatementReport,
  filterLabels?: StockStatementFilterLabels,
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./stockStatementDoc.js');
  await outputReactPdf(
    React.createElement(doc.StockStatementDoc, {
      report,
      filterLabels,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        paper: paperFromStation(station),
        showLogo: showLogoFromStation(station),
        generatedAt: report.generatedAt,
      },
    }),
    stockStatementFileName(report),
    output,
  );
}
