import React from 'react';
import type { DayBookReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';
import { paperFromStation } from './reportConfig.js';
import type { ReportDocContext } from './reportDocKit.js';

export const dayBookFileName = (report: Pick<DayBookReport, 'date'>) => `Day-Book-${report.date}`;

export async function generateDayBookPdf(
  station: { name?: string; settings?: unknown } | null,
  report: DayBookReport,
  output: PdfOutput = 'save',
): Promise<void> {
  const { DayBookDoc } = await import('./dayBookDoc.js');
  const ctx: ReportDocContext = {
    stationName: station?.name,
    letterhead: letterheadFromStation(station),
    paper: paperFromStation(station),
    showLogo: showLogoFromStation(station),
    generatedAt: report.generatedAt,
  };
  await outputReactPdf(
    React.createElement(DayBookDoc, { report, ctx }),
    dayBookFileName(report),
    output,
  );
}
