import React from 'react';
import type { AttendantHandoverReport } from '@pump/shared';
import {
  C,
  KpiStrip,
  PTable,
  ReportDoc,
  SectionTitle,
  rs,
  dShort,
  type PCol,
  type PRow,
  type ReportDocContext,
} from './reportDocKit.js';

export interface AttendantVarianceDocFilters {
  period: string;
  attendant: string;
  du: string;
  nonZeroOnly: string;
}

const SUMMARY_COLS: PCol[] = [
  { header: 'Attendant', flex: 1.4 },
  { header: 'Shifts', flex: 0.55, align: 'right', mono: true },
  { header: 'Drawers', flex: 0.65, align: 'right', mono: true },
  { header: 'Total short', flex: 1.05, align: 'right', mono: true },
  { header: 'Total excess', flex: 1.05, align: 'right', mono: true },
  { header: 'Net', flex: 0.9, align: 'right', mono: true, strong: true },
  { header: 'Largest short', flex: 1.05, align: 'right', mono: true },
  { header: 'Short drawers', flex: 0.8, align: 'right', mono: true },
];

const DETAIL_COLS: PCol[] = [
  { header: 'Date', flex: 0.85 },
  { header: 'Shift', flex: 1.05 },
  { header: 'DU', flex: 1.05 },
  { header: 'Expected', flex: 1.1, align: 'right', mono: true },
  { header: 'Declared', flex: 1.1, align: 'right', mono: true },
  { header: 'Variance', flex: 1.1, align: 'right', mono: true, strong: true },
];

export const AttendantVarianceDoc: React.FC<{
  report: AttendantHandoverReport;
  filters: AttendantVarianceDocFilters;
  ctx: ReportDocContext;
}> = ({ report, filters, ctx }) => {
  const variance = report.variance;

  const summaryRows: PRow[] = variance.attendants.map((attendant) => ({
    kind: 'row',
    cells: [
      { text: attendant.attendantName, bold: true },
      String(attendant.shiftCount),
      String(attendant.drawerCount),
      { text: rs(attendant.short), color: attendant.short < 0 ? C.danger : C.muted },
      { text: rs(attendant.excess), color: attendant.excess > 0 ? C.amber : C.muted },
      rs(attendant.net),
      { text: rs(attendant.largestShort), color: attendant.largestShort < 0 ? C.danger : C.muted },
      String(attendant.shortDrawerCount),
    ],
  }));

  summaryRows.push({
    kind: 'total',
    cells: [
      'All attendants',
      String(variance.shiftCount),
      String(variance.drawerCount),
      rs(variance.short),
      rs(variance.excess),
      rs(variance.net),
      rs(variance.largestShort),
      String(variance.shortDrawerCount),
    ],
  });

  const detailRows: PRow[] = [];
  for (const attendant of variance.attendants) {
    const lines = variance.lines.filter((line) => line.attendantId === attendant.attendantId);
    detailRows.push({
      kind: 'group',
      label: attendant.attendantName,
      detail:
        filters.nonZeroOnly === 'Yes'
          ? `${lines.length} non-zero Handover Drawers of ${attendant.drawerCount}`
          : `${lines.length} Handover Drawers in detail of ${attendant.drawerCount}`,
    });

    if (lines.length === 0) {
      detailRows.push({
        kind: 'row',
        highlight: 'muted',
        cells: ['No non-zero Handover Drawer variances'],
      });
      continue;
    }

    for (const line of lines) {
      detailRows.push({
        kind: 'row',
        highlight: line.variance <= -400 ? 'danger' : undefined,
        cells: [
          dShort(line.date),
          line.shift,
          line.du,
          rs(line.expected),
          rs(line.declared),
          {
            text: rs(line.variance),
            color: line.variance < 0 ? C.danger : line.variance > 0 ? C.amber : C.muted,
          },
        ],
      });
    }

    detailRows.push({
      kind: 'subtotal',
      cells: [
        `${attendant.attendantName} — displayed subtotal`,
        '',
        '',
        rs(attendant.visibleExpected),
        rs(attendant.visibleDeclared),
        rs(attendant.visibleExpected - attendant.visibleDeclared),
      ],
    });
  }

  return (
    <ReportDoc
      frame={{
        title: 'ATTENDANT HANDOVER REPORT',
        subtitle: 'Drawer variance over the selected Business-Date range',
        filters: [
          { label: 'Period', value: filters.period },
          { label: 'Attendant', value: filters.attendant },
          { label: 'DU', value: filters.du },
          { label: 'Non-zero only', value: filters.nonZeroOnly },
        ],
        letterhead: ctx.letterhead,
        stationName: ctx.stationName,
        showLogo: ctx.showLogo,
        paper: ctx.paper,
        generatedAt: ctx.generatedAt,
        notes: [
          {
            text: 'The Attendant Handover Report is read-only; no variance is posted or recovered from an Attendant.',
          },
          {
            text: 'Drawer Reconciliation: expected = Opening Float + DU cash sales − Cash Drops; variance = declared cash − expected.',
          },
          { text: 'Office count variance at Shift close is separate and is not included.' },
        ],
      }}
      orientation="landscape"
      pages={[
        <React.Fragment key="attendant-variance">
          <KpiStrip
            items={[
              {
                l: 'Net variance',
                v: rs(variance.net),
                c: variance.net < 0 ? C.danger : variance.net > 0 ? C.amber : C.muted,
              },
              {
                l: 'Total short',
                v: rs(variance.short),
                c: variance.short === 0 ? C.muted : C.danger,
              },
              {
                l: 'Total excess',
                v: rs(variance.excess),
                c: variance.excess === 0 ? C.muted : C.amber,
              },
              { l: 'Short drawers', v: `${variance.shortDrawerCount} of ${variance.drawerCount}` },
            ]}
          />
          <SectionTitle>Summary by attendant</SectionTitle>
          <PTable cols={SUMMARY_COLS} rows={summaryRows} />
          <SectionTitle>Detail by attendant</SectionTitle>
          <PTable cols={DETAIL_COLS} rows={detailRows} />
        </React.Fragment>,
      ]}
    />
  );
};
