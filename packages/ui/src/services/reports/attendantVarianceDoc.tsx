import React from 'react';
import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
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
import type { AttendantVarianceGroup } from './attendantVarianceModel.js';
import { formatBusinessDate } from '../../utils/format.js';

export interface AttendantVarianceDocFilters {
  period: string;
  attendant: string;
  du: string;
  nonZeroOnly: string;
}

const varianceStyles = StyleSheet.create({
  detailBand: { marginTop: 4 },
  attendantTitle: { fontSize: 8.5, fontWeight: 700, color: C.ink, marginBottom: 3 },
  emptyDetail: { fontSize: 8.5, color: C.muted, marginBottom: 4 },
  foot: { position: 'absolute', bottom: 22, left: 32, right: 32, fontSize: 7.5, color: C.muted },
});

export interface AttendantVarianceDocContext {
  stationName?: string;
  letterhead?: Letterhead;
  paper: 'A4' | 'LETTER';
  showLogo?: boolean;
  generatedAt: string;
}

export const AttendantVarianceDoc: React.FC<{
  groups: AttendantVarianceGroup[];
  filters: AttendantVarianceDocFilters;
  ctx: AttendantVarianceDocContext;
}> = ({ groups, filters, ctx }) => {
  const lines = groups.flatMap((group) => group.lines);
  const short = lines
    .filter((line) => line.variance < 0)
    .reduce((sum, line) => sum + line.variance, 0);
  const excess = lines
    .filter((line) => line.variance > 0)
    .reduce((sum, line) => sum + line.variance, 0);
  const net = short + excess;
  const shiftsShort = lines.filter((line) => line.variance < 0).length;
  const drawerCount = groups.reduce((sum, group) => sum + group.shifts, 0);

  const summaryColumns: Col[] = [
    { header: 'Attendant', flex: 1.6 },
    { header: 'Drawers', flex: 0.8, align: 'right', mono: true },
    { header: 'Short', flex: 1.2, align: 'right', mono: true },
    { header: 'Excess', flex: 1.2, align: 'right', mono: true },
    { header: 'Net', flex: 1.2, align: 'right', mono: true, strong: true },
  ];

  const summaryRows: Cell[][] = groups.map((group) => {
    const groupLines = group.lines;
    const groupShort = groupLines
      .filter((line) => line.variance < 0)
      .reduce((sum, line) => sum + line.variance, 0);
    const groupExcess = groupLines
      .filter((line) => line.variance > 0)
      .reduce((sum, line) => sum + line.variance, 0);
    return [
      { text: group.attendant, strong: true },
      { text: String(group.shifts) },
      { text: inr(groupShort), color: groupShort < 0 ? C.danger : C.muted },
      { text: inr(groupExcess), color: groupExcess > 0 ? C.amber : C.muted },
      { text: inr(groupShort + groupExcess) },
    ];
  });

  const detailColumns: Col[] = [
    { header: 'Date', flex: 1 },
    { header: 'Shift', flex: 1.2 },
    { header: 'DU', flex: 1.2 },
    { header: 'Expected', flex: 1.3, align: 'right', mono: true },
    { header: 'Declared', flex: 1.3, align: 'right', mono: true },
    { header: 'Variance', flex: 1.3, align: 'right', mono: true, strong: true },
  ];

  const detailRow = (line: (typeof lines)[number]): Cell[] => [
    { text: formatBusinessDate(line.date) },
    { text: line.shift },
    { text: line.du },
    { text: inr(line.expected) },
    { text: inr(line.declared) },
    {
      text: inr(line.variance),
      color: line.variance < 0 ? C.danger : line.variance > 0 ? C.amber : C.muted,
    },
  ];

  return (
    <Document>
      <Page size={ctx.paper} style={s.page}>
        <LetterheadBand
          title="ATTENDANT CASH VARIANCE (SHORTAGE) REPORT"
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
            <Text style={[s.kpiVal, { color: net < 0 ? C.danger : net > 0 ? C.amber : C.success }]}>
              {inr(net)}
            </Text>
          </View>
          <View style={s.kpi}>
            <Text style={s.kpiLabel}>Total short</Text>
            <Text style={[s.kpiVal, { color: C.danger }]}>{inr(short)}</Text>
          </View>
          <View style={s.kpi}>
            <Text style={s.kpiLabel}>Total excess</Text>
            <Text style={[s.kpiVal, { color: C.amber }]}>{inr(excess)}</Text>
          </View>
          <View style={s.kpi}>
            <Text style={s.kpiLabel}>Drawers short</Text>
            <Text style={s.kpiVal}>{`${shiftsShort} of ${drawerCount}`}</Text>
          </View>
        </View>

        <Text style={s.h2}>Summary by attendant</Text>
        <TableView
          columns={summaryColumns}
          rows={summaryRows}
          total={[
            { text: 'All attendants' },
            { text: String(drawerCount) },
            { text: inr(short) },
            { text: inr(excess) },
            { text: inr(net) },
          ]}
        />

        <Text style={s.h2}>
          {filters.nonZeroOnly === 'Yes'
            ? 'Detail by attendant — Shifts with a non-zero variance only'
            : 'Detail by attendant — Handover Drawers'}
        </Text>
        {groups.map((group) => (
          <View key={group.attendant} wrap={false} style={varianceStyles.detailBand}>
            <Text style={varianceStyles.attendantTitle}>{group.attendant}</Text>
            {group.lines.length > 0 ? (
              <TableView columns={detailColumns} rows={group.lines.map(detailRow)} keepHeader />
            ) : (
              <Text style={varianceStyles.emptyDetail}>No non-zero variance drawers</Text>
            )}
          </View>
        ))}

        <Text style={varianceStyles.foot}>
          Generated {ctx.generatedAt} · No shortage is posted or recovered from this report.
        </Text>
      </Page>
    </Document>
  );
};
