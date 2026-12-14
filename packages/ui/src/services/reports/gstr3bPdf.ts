import React from 'react';
import type { Gstr3bReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { paperFromStation } from './reportConfig.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';

export const gstr3bFileName = (report: Pick<Gstr3bReport, 'from' | 'to'>): string =>
  `GSTR3B_${report.from}_${report.to}`;

/** GSTR-3B PDF from the core read model; lazy-loads @react-pdf/renderer. */
export async function generateGstr3bPdf(
  station: { name?: string; settings?: unknown } | null,
  report: Gstr3bReport,
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./gstr3bDoc.js');
  await outputReactPdf(
    React.createElement(doc.Gstr3bDoc, {
      data: report,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        paper: paperFromStation(station),
        showLogo: showLogoFromStation(station),
        generatedAt: report.generatedAt,
      },
    }),
    gstr3bFileName(report),
    output,
  );
}
