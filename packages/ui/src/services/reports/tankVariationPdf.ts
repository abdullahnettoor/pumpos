import React from 'react';
import type { TankVariationReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { paperFromStation } from './reportConfig.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';
import type { TankVariationFilterLabels } from './tankVariationDoc.js';

/** `Tank_Variation_2026-10-01_2026-10-31` (`.pdf` is added on save). */
export const tankVariationFileName = (report: Pick<TankVariationReport, 'from' | 'to'>): string =>
  `Tank_Variation_${report.from}_${report.to}`;

/**
 * Fuel Tank Stock & Variation Register PDF, saved or printed through the
 * pluggable PDF route. Imports `@react-pdf/renderer` lazily.
 */
export async function generateTankVariationPdf(
  station: { name?: string; settings?: unknown } | null,
  report: TankVariationReport,
  filterLabels?: TankVariationFilterLabels,
  detailTankId?: string,
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./tankVariationDoc.js');
  await outputReactPdf(
    React.createElement(doc.TankVariationDoc, {
      report,
      filterLabels,
      detailTankId,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        paper: paperFromStation(station),
        showLogo: showLogoFromStation(station),
        generatedAt: report.generatedAt,
      },
    }),
    tankVariationFileName(report),
    output,
  );
}
