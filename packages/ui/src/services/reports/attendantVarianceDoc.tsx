import React from 'react';
import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import type { AttendantHandoverReport } from '@pump/shared';
import {
  C,
  LetterheadBand,
  TableView,
  inr,
  s,
  type Cell,
  type Col,
  type Letterhead,
} from './shiftSummaryDoc.js';
import { formatBusinessDate, formatDateTime } from '../../utils/format.js';

export interface AttendantVarianceDocFilters {
  period: string;
  attendant: string;
  du: string;
  nonZeroOnly: string;
}

export interface AttendantVarianceDocContext {
  stationName?: string;
  letterhead?: Letterhead;
  paper: 'A4' | 'LETTER';
  showLogo?: boolean;
  generatedAt: string;
}

const varianceStyles = StyleSheet.create({
  detailBand: { marginTop: 8 },
  groupTitle: { fontSize: 8.5, fontWeight: 700, color: C.ink, marginBottom: 3 },
  groupMeta: { fontSize: 7.5, color: C.muted, marginBottom: 4 },
  emptyDetail: { fontSize: 8.5, color: C.muted, marginBottom: 4 },
  note: { fontSize: 8, color: C.muted, marginTop: 5 },
  foot: { position: 'absolute', bottom: 22, left: 32, right: 32, fontSize: 7.5, color: C.muted },
});

export const AttendantVarianceDoc: React.FC<{
  report: AttendantHandoverReport;
  filters: AttendantVarianceDocFilters;
  ctx: AttendantVarianceDocContext;
}> = ({ report, filters, ctx }) => {
  const variance = report.variance;

  const summaryColumns: Col[] = [
    { header: 'Attendant', flex: 1.4, strong: true },
    { header: 'Shifts', flex: 0.6, align: 'right', mono: true },
    { header: 'Drawers', flex: 0.7, align: 'right', mono: true },
    { header: 'Total short', flex: 1.1, align: 'right', mono: true },
    { header: 'Total excess', flex: 1.1, align: 'right', mono: true },
    { header: 'Net', flex: 1, align: 'right', mono: true, strong: true },
    { header: 'Largest short', flex: 1.2, align: 'right', mono: true },
    { header: 'Short drawers', flex: 0.9, align: 'right', mono: true },
  ];

  const summaryRows: Cell[][] = variance.attendants.map((attendant) => [
    { text: attendant.attendantName },
    { text: String(attendant.shiftCount) },
    { text: String(attendant.drawerCount) },
    { text: inr(attendant.short), color: attendant.short < 0 ? C.danger : C.muted },
    { text: inr(attendant.excess), color: attendant.excess > 0 ? C.amber : C.muted },
    { text: inr(attendant.net) },
    { text: inr(attendant.largestShort), color: attendant.largestShort < 0 ? C.danger : C.muted },
    { text: String(attendant.shortDrawerCount) },
  ]);

  const detailColumns: Col[] = [
    { header: 'Date', flex: 1 },
    { header: 'Shift', flex: 1.2 },
    { header: 'DU', flex: 1.2 },
    { header: 'Expected', flex: 1.3, align: 'right', mono: true },
    { header: 'Declared', flex: 1.3, align: 'right', mono: true },
    { header: 'Variance', flex: 1.3, align: 'right', mono: true, strong: true },
  ];

  return (
    <Document>
      <Page size={ctx.paper} style={s.page}>
        <LetterheadBand
          title="ATTENDANT HANDOVER VARIANCE REPORT"
          stationName={ctx.stationName}
          letterhead={ctx.letterhead}
          showLogo={ctx.showLogo}
        />
        <Text style={s.sub}>
          Period: {filters.period} · Attendant: {filters.attendant} · DU: {filters.du} · Non-zero
          only: {filters.nonZeroOnly}
        </Text>
        <Text style={s.sub}>
          View-only: Handover Drawer variance. The office count variance at Shift close is excluded.
        </Text>

        <View style={s.kpiRow}>
          <View style={s.kpi}>
            <Text style={s.kpiLabel}>Net variance</Text>
            <Text
              style={[
                s.kpiVal,
                { color: variance.net < 0 ? C.danger : variance.net > 0 ? C.amber : C.success },
              ]}
            >
              {inr(variance.net)}
            </Text>
          </View>
          <View style={s.kpi}>
            <Text style={s.kpiLabel}>Total short</Text>
            <Text style={[s.kpiVal, { color: C.danger }]}>{inr(variance.short)}</Text>
          </View>
          <View style={s.kpi}>
            <Text style={s.kpiLabel}>Total excess</Text>
            <Text style={[s.kpiVal, { color: C.amber }]}>{inr(variance.excess)}</Text>
          </View>
          <View style={s.kpi}>
            <Text style={s.kpiLabel}>Short drawers</Text>
            <Text
              style={s.kpiVal}
            >{`${variance.shortDrawerCount} of ${variance.drawerCount}`}</Text>
          </View>
        </View>

        <Text style={s.h2}>Summary by attendant</Text>
        <TableView
          columns={summaryColumns}
          rows={summaryRows}
          total={[
            { text: 'All attendants' },
            { text: String(variance.shiftCount) },
            { text: String(variance.drawerCount) },
            { text: inr(variance.short) },
            { text: inr(variance.excess) },
            { text: inr(variance.net) },
            { text: inr(variance.largestShort) },
            { text: String(variance.shortDrawerCount) },
          ]}
        />

        <Text style={s.h2}>Detail by attendant</Text>
        {variance.attendants.map((attendant) => {
          const lines = variance.lines.filter((line) => line.attendantId === attendant.attendantId);
          const detailRows: Cell[][] = lines.map((line) => [
            { text: formatBusinessDate(line.date) },
            { text: line.shift },
            { text: line.du },
            { text: inr(line.expected) },
            { text: inr(line.declared) },
            {
              text: inr(line.variance),
              color: line.variance < 0 ? C.danger : line.variance > 0 ? C.amber : C.muted,
            },
          ]);

          return (
            <View key={attendant.attendantId} wrap={false} style={varianceStyles.detailBand}>
              <Text style={varianceStyles.groupTitle}>{attendant.attendantName}</Text>
              <Text
                style={varianceStyles.groupMeta}
              >{`${lines.length} of ${attendant.drawerCount} drawers with variance`}</Text>
              {lines.length > 0 ? (
                <TableView
                  columns={detailColumns}
                  rows={detailRows}
                  totals={[
                    [
                      {
                        text: `${attendant.attendantName} — short ${inr(attendant.short)} · excess ${inr(attendant.excess)}`,
                      },
                      { text: '' },
                      { text: '' },
                      { text: inr(attendant.expected) },
                      { text: inr(attendant.declared) },
                      { text: inr(attendant.net) },
                    ],
                  ]}
                  spanLabel
                  keepHeader
                />
              ) : (
                <Text style={varianceStyles.emptyDetail}>No non-zero variance Drawers</Text>
              )}
            </View>
          );
        })}

        <Text style={varianceStyles.note}>
          Drawer Reconciliation: expected = Opening Float + DU cash sales − Cash Drops; variance =
          declared cash − expected. Attendant variance is separate from the office count variance at
          Shift close.
        </Text>
        <Text style={varianceStyles.note}>
          View-only: no shortage is posted to the ledger or recovered from an Attendant.
        </Text>

        <Text style={varianceStyles.foot}>
          Generated {formatDateTime(ctx.generatedAt)} · No shortage is posted or recovered from this
          report.
        </Text>
      </Page>
    </Document>
  );
};
