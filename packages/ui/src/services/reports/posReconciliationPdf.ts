import React from 'react';
import type { PosReconciliationReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';
import { paperFromStation } from './reportConfig.js';
import type { PosReconciliationDocFilters } from './posReconciliationDoc.js';

export const posReconciliationFileName = (
  report: Pick<PosReconciliationReport, 'from' | 'to'>,
): string => `POS_Reconciliation_${report.from}_${report.to}`;

export async function generatePosReconciliationPdf(
  station: { name?: string; settings?: unknown } | null,
  report: PosReconciliationReport,
  filters: PosReconciliationDocFilters,
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./posReconciliationDoc.js');
  await outputReactPdf(
    React.createElement(doc.PosReconciliationDoc, {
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
    posReconciliationFileName(report),
    output,
  );
}
