import React from 'react';
import {
  round2,
  type ShiftCashVarianceDay,
  type ShiftCashVarianceReport,
  type ShiftCashVarianceShift,
} from '@pump/shared';
import {
  C,
  Column,
  Columns,
  KpiStrip,
  PTable,
  ReportDoc,
  SectionTitle,
  amt,
  dShort,
  rs,
  type PCell,
  type PCol,
  type PRow,
  type ReportDocContext,
} from './reportDocKit.js';

export interface ShiftCashVarianceDocFilters {
  period: string;
  shift: string;
  attendant: string;
  du: string;
  varianceOnly: string;
}

const COLS: PCol[] = [
  { header: 'Date', flex: 0.7 },
  { header: 'Shift', flex: 1.05, mono: true },
  { header: 'Attendant / DU', flex: 1.6, strong: true },
  { header: 'Opening float (₹)', flex: 1.05, align: 'right', mono: true },
  { header: 'Cash sales (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Cash drops (₹)', flex: 1.05, align: 'right', mono: true },
  { header: 'Expected (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Declared / counted (₹)', flex: 1.45, align: 'right', mono: true },
  { header: 'Variance (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'Remarks', flex: 2.5 },
];

const MONTH_COLS: PCol[] = [
  { header: 'Date', flex: 0.9 },
  { header: 'Shifts', flex: 0.6, align: 'right', mono: true },
  { header: 'Attendant (₹)', flex: 1.2, align: 'right', mono: true },
  { header: 'Office (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'Total (₹)', flex: 1.1, align: 'right', mono: true, strong: true },
];

const DENOM_COLS: PCol[] = [
  { header: 'Denomination', flex: 1.4 },
  { header: 'Count', flex: 0.8, align: 'right', mono: true },
  { header: 'Value (₹)', flex: 1.3, align: 'right', mono: true },
];

const sum = <T,>(items: T[], fn: (item: T) => number) =>
  round2(items.reduce((acc, item) => acc + fn(item), 0));

const varTone = (n: number) => (n < -0.005 ? C.danger : n > 0.005 ? C.amber : C.muted);
const amtSigned = (n: number) => (n > 0.005 ? `+${amt(n)}` : amt(n));

const varianceCell = (n: number, bold = false): PCell => ({
  text: amtSigned(n),
  color: varTone(n),
  bold,
});

const drawerRemark = (n: number) =>
  n < -0.005 ? 'Short at Handover' : n > 0.005 ? 'Excess at Handover' : 'Tallied';

function shiftVarianceRows(s: ShiftCashVarianceShift): PRow[] {
  const rows: PRow[] = s.drawers.map((d) => ({
    kind: 'row',
    highlight: d.variance <= -400 ? 'danger' : undefined,
    cells: [
      dShort(s.date),
      s.shiftLabel,
      { text: `${d.attendantName} · ${d.duName}` },
      amt(d.openingFloat),
      amt(d.cashSales),
      d.cashDrops ? amt(d.cashDrops) : '',
      amt(d.expected),
      amt(d.declared),
      varianceCell(d.variance),
      drawerRemark(d.variance),
    ],
  }));
  rows.push({
    kind: 'row',
    cells: [
      dShort(s.date),
      s.shiftLabel,
      { text: 'Office count', color: C.green },
      '',
      '',
      s.unnamedCloseDrops ? amt(s.unnamedCloseDrops) : '',
      { text: amt(s.officeExpected), bold: true },
      { text: amt(s.officeCounted), bold: true },
      varianceCell(s.officeVariance, true),
      Math.abs(s.officeVariance) < 0.005 ? 'Counted = declared total' : 'Office count variance',
    ],
  });
  return rows;
}

function shiftVarianceDayRows(
  day: ShiftCashVarianceShift[],
  daySummary?: ShiftCashVarianceDay,
): PRow[] {
  const drawers = day.flatMap((s) => s.drawers);
  const attendant = daySummary?.attendantVariance ?? sum(day, (s) => s.attendantVariance);
  const office = daySummary?.officeVariance ?? sum(day, (s) => s.officeVariance);
  const total = daySummary?.totalVariance ?? round2(attendant + office);
  return [
    ...day.flatMap(shiftVarianceRows),
    {
      kind: 'subtotal',
      cells: [
        `${dShort(day[0].date)} day total`,
        '',
        '',
        amt(sum(drawers, (d) => d.openingFloat)),
        amt(sum(drawers, (d) => d.cashSales)),
        amt(sum(drawers, (d) => d.cashDrops)),
        amt(sum(drawers, (d) => d.expected)),
        amt(sum(drawers, (d) => d.declared)),
        varianceCell(total, true),
        `Attendant ${amtSigned(attendant)} · Office ${amtSigned(office)}`,
      ],
    },
  ];
}

const monthRows = (days: ShiftCashVarianceDay[]): PRow[] =>
  days.map((d) => ({
    kind: 'row',
    cells: [
      dShort(d.date),
      String(d.shifts),
      varianceCell(d.attendantVariance),
      varianceCell(d.officeVariance),
      varianceCell(d.totalVariance, true),
    ],
  }));

export const ShiftCashVarianceDoc: React.FC<{
  report: ShiftCashVarianceReport;
  filters: ShiftCashVarianceDocFilters;
  ctx: ReportDocContext;
}> = ({ report, filters, ctx }) => {
  const { summary, shifts, days, denominations } = report;
  const dates = [...new Set(shifts.map((s) => s.date))];
  const half = Math.ceil(days.length / 2);

  const dayByDate = new Map(days.map((d) => [d.date, d]));

  const detailRows: PRow[] =
    dates.length > 0
      ? dates.flatMap((d) =>
          shiftVarianceDayRows(
            shifts.filter((s) => s.date === d),
            dayByDate.get(d),
          ),
        )
      : [{ kind: 'row', highlight: 'muted', cells: ['No shifts match the selected filters.'] }];

  const periodTotalRow: PRow = {
    kind: 'total',
    cells: [
      'Period',
      String(summary.shiftCount),
      varianceCell(summary.attendantVariance),
      varianceCell(summary.officeVariance),
      varianceCell(summary.netVariance, true),
    ],
  };

  const largestShortLabel = summary.largestShort
    ? `Largest short · ${summary.largestShort.attendantName}`
    : 'Largest short';
  const largestShortValue = summary.largestShort ? rs(summary.largestShort.amount) : rs(0);

  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        title: 'SHIFT CASH VARIANCE REPORT',
        subtitle:
          'Each Shift’s cash, Drawer by Drawer at Handover (attendant variance), then the office count at close (office count variance).',
        filters: [
          { label: 'Period', value: filters.period },
          { label: 'Shift', value: filters.shift },
          { label: 'Attendant', value: filters.attendant },
          { label: 'DU', value: filters.du },
          { label: 'Variance only', value: filters.varianceOnly },
        ],
        letterhead: ctx.letterhead,
        stationName: ctx.stationName,
        showLogo: ctx.showLogo,
        paper: ctx.paper,
        generatedAt: ctx.generatedAt,
        notes: [
          {
            text: 'Attendant level, per Drawer at Handover: expected = Opening Float + DU cash sales − Cash Drops; variance = declared − expected. Office level, at Shift close: expected = total declared − Cash Drops that name no Drawer; variance = counted − expected.',
          },
          {
            text: 'The two levels are separate (#287): an attendant variance never repeats in the office count. Card, UPI, credit and OMC card sales never enter either.',
          },
          {
            text: 'View-only: attendant shortages are not posted to the ledger. Only cash the office received reaches Cash in Hand (see the Cash Book).',
          },
        ],
      }}
      pages={[
        <React.Fragment key="detail">
          <KpiStrip
            items={[
              {
                l: 'Attendant variance (net)',
                v: rs(summary.attendantVariance),
                c: varTone(summary.attendantVariance),
              },
              {
                l: 'Office variance (net)',
                v: rs(summary.officeVariance),
                c: varTone(summary.officeVariance),
              },
              {
                l: 'Shifts with a variance',
                v: `${summary.shiftsWithVariance} of ${summary.shiftCount}`,
              },
              {
                l: largestShortLabel,
                v: largestShortValue,
                c: summary.largestShort ? C.danger : C.muted,
              },
            ]}
          />
          <SectionTitle>
            {dates.length > 0
              ? `Shift detail — ${dShort(dates[0])} to ${dShort(dates[dates.length - 1])}`
              : 'Shift detail'}
          </SectionTitle>
          <PTable cols={COLS} rows={detailRows} />
        </React.Fragment>,
        <React.Fragment key="month">
          <Columns>
            <Column>
              <SectionTitle>{`Day summary — ${filters.period}`}</SectionTitle>
              <PTable
                cols={MONTH_COLS}
                rows={
                  days.length === 0
                    ? [{ kind: 'row', highlight: 'muted', cells: ['No closed shifts in period.'] }]
                    : days.length <= half
                      ? [...monthRows(days.slice(0, half)), periodTotalRow]
                      : monthRows(days.slice(0, half))
                }
              />
            </Column>
            {days.length > half && (
              <Column>
                <SectionTitle> </SectionTitle>
                <PTable cols={MONTH_COLS} rows={[...monthRows(days.slice(half)), periodTotalRow]} />
              </Column>
            )}
            {denominations && (
              <Column>
                <SectionTitle>Denomination count</SectionTitle>
                <PTable
                  cols={DENOM_COLS}
                  rows={[
                    {
                      kind: 'group',
                      label: `Shift ${denominations.shiftLabel}`,
                      detail: 'office count at close',
                    },
                    ...denominations.lines.map((l) => ({
                      kind: 'row' as const,
                      cells: [l.label, String(l.count), amt(l.value)],
                    })),
                    { kind: 'total', cells: ['Counted', '', amt(denominations.counted)] },
                  ]}
                />
              </Column>
            )}
          </Columns>
        </React.Fragment>,
      ]}
    />
  );
};
