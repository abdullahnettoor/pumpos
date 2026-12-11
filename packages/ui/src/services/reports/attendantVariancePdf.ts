import React from 'react';
import type { AttendantHandoverReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';
import { paperFromStation } from './reportConfig.js';
import type { AttendantVarianceDocFilters } from './attendantVarianceDoc.js';
import type { AttendantVarianceGroup } from './attendantVarianceModel.js';

export const attendantVarianceFileName = (
  report: Pick<AttendantHandoverReport, 'from' | 'to'>,
): string => `Attendant_Cash_Variance_${report.from}_${report.to}`;

export async function generateAttendantVariancePdf(
  station: { name?: string; settings?: unknown } | null,
  report: AttendantHandoverReport,
  groups: AttendantVarianceGroup[],
  filters: AttendantVarianceDocFilters,
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./attendantVarianceDoc.js');
  await outputReactPdf(
    React.createElement(doc.AttendantVarianceDoc, {
      groups,
      filters,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        paper: paperFromStation(station),
        showLogo: showLogoFromStation(station),
        generatedAt: report.generatedAt,
      },
    }),
    attendantVarianceFileName(report),
    output,
  );
}
