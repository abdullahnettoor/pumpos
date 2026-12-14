import React from 'react';
import type { Gstr1Report } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { paperFromStation } from './reportConfig.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';

export const gstr1FileName = (report: Pick<Gstr1Report, 'from' | 'to'>): string =>
  `GSTR1_${report.from}_${report.to}`;

/** GSTR-1 PDF from the core read model; lazy-loads @react-pdf/renderer. */
export async function generateGstr1Pdf(
  station: { name?: string; settings?: unknown } | null,
  report: Gstr1Report,
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./gstr1Doc.js');
  await outputReactPdf(
    React.createElement(doc.Gstr1Doc, {
      data: report,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        paper: paperFromStation(station),
        showLogo: showLogoFromStation(station),
        generatedAt: report.generatedAt,
      },
    }),
    gstr1FileName(report),
    output,
  );
}
