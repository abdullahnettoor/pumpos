import React from 'react';
import {
  Circle,
  Line,
  Polyline,
  Rect,
  StyleSheet,
  Svg,
  Text as PdfSvgText,
  View,
  Text,
} from '@react-pdf/renderer';
import {
  formatBusinessRangeLabel,
  formatCalendarDate,
  type StockRemark,
  type TankVariationDayRow,
  type TankVariationReport,
  type TankVariationTankSummary,
} from '@pump/shared';
import {
  C,
  KpiStrip,
  PTable,
  ReportDoc,
  SectionTitle,
  amt,
  dShort,
  num,
  pct,
  qty,
  rs0,
  type PCol,
  type PRow,
  type ReportDocContext,
} from './reportDocKit.js';

export interface TankVariationFilterLabels {
  tank?: string;
  fuel?: string;
}

// react-pdf renders font props on SVG <Text> but its types omit them.
const SvgText = PdfSvgText as unknown as React.FC<
  React.ComponentProps<typeof PdfSvgText> & { fontSize?: number; fontFamily?: string }
>;

const CUMULATIVE_INK = '#1E3A5F';
const ABNORMAL_BAND_FILL = '#F6E3E0';

const styles = StyleSheet.create({
  emptyMsg: { fontSize: 8.5, color: C.muted, marginTop: 4 },
  chartCard: {
    borderWidth: 0.5,
    borderColor: C.line,
    borderRadius: 5,
    padding: 8,
    marginTop: 4,
    backgroundColor: C.white,
  },
  chartHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  chartTitle: { fontSize: 7.5, fontWeight: 700, color: C.ink },
  chartSub: { fontSize: 6.5, color: C.muted, marginTop: 1 },
  legend: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  swatch: { width: 7, height: 7, borderRadius: 1.5 },
  swatchLoss: { backgroundColor: C.danger },
  swatchExcess: { backgroundColor: C.success },
  swatchAbnormal: { backgroundColor: ABNORMAL_BAND_FILL, borderWidth: 0.5, borderColor: C.danger },
  lineSwatch: { width: 10, height: 2, borderRadius: 1, backgroundColor: CUMULATIVE_INK },
  legendText: { fontSize: 6.5, color: C.body },
});

interface StockVariationPoint {
  date: string;
  varianceL: number;
  abnormal: boolean;
}

const StockVariationChart = ({
  title,
  subtitle,
  points,
  width = 770,
  height = 118,
}: {
  title: string;
  subtitle?: string;
  points: StockVariationPoint[];
  width?: number;
  height?: number;
}) => {
  const padL = 38;
  const padR = 44;
  const padT = 12;
  const padB = 20;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const cumulative: number[] = [];
  for (const p of points) {
    const prev = cumulative.at(-1) ?? 0;
    cumulative.push(Math.round((prev + p.varianceL) * 100) / 100);
  }

  const maxDaily = Math.max(10, ...points.map((p) => Math.abs(p.varianceL)));
  const dailyMax = Math.ceil(maxDaily / 10) * 10;

  const cumMin = Math.min(0, ...cumulative);
  const cumMax = Math.max(0, ...cumulative);
  const cumSpan = Math.max(10, cumMax - cumMin);
  const cumPad = cumSpan * 0.12;
  const cLo = cumMin - cumPad;
  const cHi = cumMax + cumPad;

  const yZero = padT + plotH / 2;
  const yDaily = (v: number) => yZero - (v / dailyMax) * (plotH / 2);
  const yCum = (v: number) => padT + ((cHi - v) / (cHi - cLo)) * plotH;

  const step = plotW / Math.max(1, points.length);
  const barW = Math.max(4, step * 0.56);

  const cumPolyline = points
    .map((_, i) => {
      const x = Math.round((padL + i * step + step / 2) * 10) / 10;
      const y = Math.round(yCum(cumulative[i]) * 10) / 10;
      return `${x},${y}`;
    })
    .join(' ');

  const leftTicks = [dailyMax, Math.round(dailyMax / 2), 0, -Math.round(dailyMax / 2), -dailyMax];
  const rightTicks = [cHi, (cHi + cLo) / 2, cLo];

  return (
    <View style={styles.chartCard} wrap={false}>
      <View style={styles.chartHeader}>
        <View>
          <Text style={styles.chartTitle}>{title}</Text>
          {subtitle ? <Text style={styles.chartSub}>{subtitle}</Text> : null}
        </View>
        <View style={styles.legend}>
          <View style={styles.legendItem}>
            <View style={[styles.swatch, styles.swatchLoss]} />
            <Text style={styles.legendText}>Loss (L)</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.swatch, styles.swatchExcess]} />
            <Text style={styles.legendText}>Excess (L)</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={styles.lineSwatch} />
            <Text style={styles.legendText}>Cumulative (L)</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.swatch, styles.swatchAbnormal]} />
            <Text style={styles.legendText}>Abnormal day</Text>
          </View>
        </View>
      </View>

      <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {leftTicks.map((t) => {
          const y = yDaily(t);
          return (
            <React.Fragment key={t}>
              <Line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke={t === 0 ? C.muted : C.line}
                strokeWidth={t === 0 ? 0.8 : 0.4}
              />
              <SvgText
                x={padL - 4}
                y={y + 2.5}
                fill={C.muted}
                fontSize={6}
                fontFamily="Geist Mono"
                textAnchor="end"
              >
                {t === 0 ? '0' : num(t, 0, true)}
              </SvgText>
            </React.Fragment>
          );
        })}

        {rightTicks.map((t, i) => {
          const y = yCum(t);
          return (
            <SvgText
              key={i}
              x={width - padR + 4}
              y={y + 2.5}
              fill={CUMULATIVE_INK}
              fontSize={6}
              fontFamily="Geist Mono"
              textAnchor="start"
            >
              {`${num(Math.round(t), 0, true)} L`}
            </SvgText>
          );
        })}

        {points.map((p, i) =>
          p.abnormal ? (
            <Rect
              key={`ab-${p.date}`}
              x={padL + i * step + 1}
              y={padT}
              width={Math.max(4, step - 2)}
              height={plotH}
              fill={ABNORMAL_BAND_FILL}
            />
          ) : null,
        )}

        {points.map((p, i) => {
          const cx = padL + i * step + (step - barW) / 2;
          const yVal = yDaily(p.varianceL);
          const barY = p.varianceL >= 0 ? yVal : yZero;
          const barH = Math.max(1, Math.abs(yVal - yZero));
          return (
            <Rect
              key={p.date}
              x={cx}
              y={barY}
              width={barW}
              height={barH}
              fill={p.varianceL < 0 ? C.danger : C.success}
              rx={1}
            />
          );
        })}

        <Polyline points={cumPolyline} fill="none" stroke={CUMULATIVE_INK} strokeWidth={1.3} />

        {points.map((p, i) =>
          p.abnormal ? (
            <Circle
              key={`dot-${p.date}`}
              cx={padL + i * step + step / 2}
              cy={yCum(cumulative[i])}
              r={2.4}
              fill={C.danger}
              stroke={C.white}
              strokeWidth={0.7}
            />
          ) : null,
        )}

        {points.map((p, i) =>
          i === 0 || i === points.length - 1 || (i + 1) % 5 === 0 ? (
            <SvgText
              key={`x-${p.date}`}
              x={padL + i * step + step / 2}
              y={height - 5}
              fill={C.muted}
              fontSize={6}
              textAnchor="middle"
            >
              {dShort(p.date)}
            </SvgText>
          ) : null,
        )}
      </Svg>
    </View>
  );
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const tone = (n: number | null) =>
  n === null ? undefined : n < 0 ? C.danger : n > 0 ? C.success : undefined;

const remarkTone = (r: StockRemark | null): string | undefined =>
  r === 'Loss'
    ? C.danger
    : r === 'Excess'
      ? C.success
      : r === 'Evaporation Loss'
        ? C.amber
        : C.muted;

const REG_COLS: PCol[] = [
  { header: 'Date', flex: 0.75 },
  { header: 'Tank', flex: 0.45, strong: true },
  { header: 'Fuel', flex: 0.75 },
  { header: 'Opening (L)', flex: 1.1, align: 'right', mono: true },
  { header: 'Receipts (L)', flex: 1.0, align: 'right', mono: true },
  { header: 'Sales (L)', flex: 1.0, align: 'right', mono: true },
  { header: 'Expected (L)', flex: 1.1, align: 'right', mono: true },
  { header: 'Actual dip (L)', flex: 1.1, align: 'right', mono: true, strong: true },
  { header: 'Variance (L)', flex: 0.9, align: 'right', mono: true },
  { header: 'Var. %', flex: 0.75, align: 'right', mono: true },
  { header: 'Remarks', flex: 1.1 },
  { header: 'Reason', flex: 0.95 },
];

const SUM_COLS: PCol[] = [
  { header: 'Tank', flex: 0.5, strong: true },
  { header: 'Fuel', flex: 0.8 },
  { header: 'Opening (L)', flex: 1.05, align: 'right', mono: true },
  { header: 'Receipts (L)', flex: 1.05, align: 'right', mono: true },
  { header: 'Sales (L)', flex: 1.05, align: 'right', mono: true },
  { header: 'Book closing (L)', flex: 1.15, align: 'right', mono: true },
  { header: 'Dip closing (L)', flex: 1.1, align: 'right', mono: true },
  { header: 'Gain (L)', flex: 0.8, align: 'right', mono: true },
  { header: 'Loss (L)', flex: 0.8, align: 'right', mono: true },
  { header: 'Net var. (L)', flex: 0.9, align: 'right', mono: true },
  { header: '% of sales', flex: 0.8, align: 'right', mono: true },
  { header: 'Cost (₹/L)', flex: 0.8, align: 'right', mono: true },
  { header: 'Net var. (₹)', flex: 1.1, align: 'right', mono: true, strong: true },
  { header: 'Days over', flex: 0.7, align: 'right', mono: true },
];

const fmtVarPct = (v: number | null, varianceL: number | null): string => {
  if (varianceL === null) return '—';
  if (v === null) return '∞';
  return pct(v, 2, true);
};

const dayRow = (d: TankVariationDayRow): PRow => ({
  highlight: d.overLimit ? ((d.varianceL ?? 0) < 0 ? 'danger' : 'warn') : undefined,
  cells: [
    d.isPreview ? `${dShort(d.date)} *` : dShort(d.date),
    d.tankName,
    d.productCode,
    num(d.openingBook),
    d.receipts ? num(d.receipts) : '',
    num(d.sales),
    num(d.bookClosing),
    d.dipClosing !== null ? num(d.dipClosing) : '—',
    d.varianceL !== null
      ? { text: num(d.varianceL, 2, true), color: tone(d.varianceL), bold: d.overLimit }
      : '—',
    d.varianceL !== null
      ? {
          text: fmtVarPct(d.variancePct, d.varianceL),
          color: d.overLimit ? tone(d.varianceL) : undefined,
        }
      : '—',
    d.remark ? { text: d.remark, color: remarkTone(d.remark), bold: d.remark === 'Loss' } : '—',
    d.reason ?? '—',
  ],
});

const summaryPeriodRow = (t: TankVariationTankSummary, label: string): PRow => ({
  kind: 'subtotal',
  cells: [
    label,
    '',
    '',
    num(t.opening),
    num(t.receipts),
    num(t.sales),
    num(t.bookClosing),
    t.dipClosing !== null ? num(t.dipClosing) : '—',
    { text: num(t.netL, 2, true), color: tone(t.netL) },
    fmtVarPct(t.variancePct, t.netL),
    t.daysOver ? `${t.daysOver} abnormal` : t.daysWithDip ? 'OK' : 'No dips',
    '',
  ],
});

function summaryRows(tanks: TankVariationTankSummary[], report: TankVariationReport): PRow[] {
  const total = (f: (t: TankVariationTankSummary) => number) =>
    r2(tanks.reduce((a, t) => a + f(t), 0));
  const totalSales = total((t) => t.sales);
  const net = report.kpis.netVarianceL;
  const netPct = totalSales > 0 ? round2((net / totalSales) * 100) : net === 0 ? 0 : null;
  const allHaveDip = tanks.length > 0 && tanks.every((t) => t.dipClosing !== null);
  const totalDipClosing = allHaveDip ? total((t) => t.dipClosing ?? 0) : null;

  return [
    ...tanks.map((t) => ({
      cells: [
        t.tankName,
        t.productCode,
        num(t.opening),
        num(t.receipts),
        num(t.sales),
        num(t.bookClosing),
        t.dipClosing !== null ? num(t.dipClosing) : '—',
        num(t.gainL, 2, true),
        num(t.lossL),
        { text: num(t.netL, 2, true), color: tone(t.netL) },
        fmtVarPct(t.variancePct, t.netL),
        t.costPrice !== null ? num(t.costPrice) : '—',
        t.netValue !== null ? { text: amt(t.netValue), color: tone(t.netValue) } : '—',
        String(t.daysOver),
      ],
    })),
    {
      kind: 'total' as const,
      cells: [
        'All tanks',
        '',
        num(total((t) => t.opening)),
        num(total((t) => t.receipts)),
        num(totalSales),
        num(total((t) => t.bookClosing)),
        totalDipClosing !== null ? num(totalDipClosing) : '—',
        num(report.kpis.totalExcessL, 2, true),
        num(report.kpis.totalLossL),
        { text: num(net, 2, true), color: tone(net) },
        fmtVarPct(netPct, net),
        '',
        report.kpis.netVarianceValue !== null
          ? { text: amt(report.kpis.netVarianceValue), color: tone(report.kpis.netVarianceValue) }
          : '—',
        String(report.kpis.abnormalDays),
      ],
    },
  ];
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function registerRows(report: TankVariationReport, detailTankId: string | null): PRow[] {
  const rows: PRow[] = [];
  for (const t of report.tanks) {
    const ds = report.days.filter((d) => d.tankId === t.tankId);
    rows.push({
      kind: 'group',
      label: `${t.tankName} · ${t.productCode}`,
      detail: `capacity ${qty(t.capacity, t.unit, 0)} · ${t.loads} receipts · tolerance ${pct(t.tolerancePct)}`,
    });
    if (t.tankId === detailTankId || report.tanks.length === 1) {
      rows.push(...ds.map(dayRow));
      rows.push(summaryPeriodRow(t, `${t.tankName} period (${ds.length} days)`));
    } else {
      rows.push(
        summaryPeriodRow(t, `${t.tankName} period · ${ds.length} daily rows in full register`),
      );
    }
  }
  return rows;
}

export const TankVariationDoc = ({
  report,
  filterLabels,
  detailTankId,
  ctx,
}: {
  report: TankVariationReport;
  filterLabels?: TankVariationFilterLabels;
  detailTankId?: string;
  ctx: ReportDocContext;
}) => {
  const period = formatBusinessRangeLabel(report.from, report.to);
  const selectedDetailTank =
    report.tanks.find((t) => t.tankId === detailTankId) ??
    [...report.tanks].sort(
      (a, b) => b.daysOver - a.daysOver || a.tankName.localeCompare(b.tankName),
    )[0] ??
    null;

  const limitLabel =
    report.uniformTolerancePct !== null
      ? `${pct(report.uniformTolerancePct)} of sales`
      : 'Per product';

  const chartPoints: StockVariationPoint[] = selectedDetailTank
    ? report.days
        .filter((d) => d.tankId === selectedDetailTank.tankId && d.varianceL !== null)
        .map((d) => ({
          date: d.date,
          varianceL: d.varianceL ?? 0,
          abnormal: d.overLimit,
        }))
    : [];

  const abnormalNetL = round2(report.abnormalRows.reduce((a, d) => a + (d.varianceL ?? 0), 0));

  const notes = [
    {
      text: 'Book figures come from stock movements anchored to each Business Day (receipts = Decantation/Purchase; sales = nozzle litres net of testing). Dip closing is that day’s latest recorded Tank Dip.',
    },
    {
      text: 'Each day’s Opening book carries forward the previous day’s Dip closing when a dip was recorded (or Book closing otherwise), so a Variance is booked once and never carries forward.',
    },
    {
      text: `Variance = dip − book (gain positive, loss negative). A day is flagged abnormal when |Variance| exceeds the product’s tolerance % of litres sold (a Tank that sold nothing tolerates none).`,
    },
    ...(report.previewDates.length > 0
      ? [
          {
            text: `* Preview: includes open Business Day${report.previewDates.length === 1 ? '' : 's'} (${report.previewDates.map((d) => formatCalendarDate(d)).join(', ')}).`,
          },
        ]
      : []),
  ];

  const page1 = (
    <React.Fragment key="p1">
      <KpiStrip
        items={[
          { l: 'Total excess', v: qty(report.kpis.totalExcessL, 'L'), c: C.success },
          { l: 'Total loss', v: qty(report.kpis.totalLossL, 'L'), c: C.danger },
          {
            l: 'Net variance (L)',
            v: qty(report.kpis.netVarianceL, 'L', 2),
            c: tone(report.kpis.netVarianceL),
          },
          {
            l: 'Net variance at cost',
            v: report.kpis.netVarianceValue !== null ? rs0(report.kpis.netVarianceValue) : '—',
            c: tone(report.kpis.netVarianceValue),
          },
          {
            l: 'Abnormal days',
            v: String(report.kpis.abnormalDays),
            c: report.kpis.abnormalDays ? C.danger : C.success,
          },
        ]}
      />
      <SectionTitle>{`Per-tank summary — ${period}`}</SectionTitle>
      {report.tanks.length === 0 ? (
        <Text style={styles.emptyMsg}>No tanks match the selected filters.</Text>
      ) : (
        <PTable cols={SUM_COLS} rows={summaryRows(report.tanks, report)} />
      )}
      {selectedDetailTank && chartPoints.length > 0 ? (
        <>
          <SectionTitle>{`Daily stock variation graph — ${selectedDetailTank.tankName}`}</SectionTitle>
          <StockVariationChart
            title={`Daily variance (L) & cumulative trend — ${selectedDetailTank.tankName}`}
            subtitle={`Red = loss, Green = excess · Highlighted bands mark days exceeding ±${pct(selectedDetailTank.tolerancePct)} tolerance`}
            points={chartPoints}
          />
        </>
      ) : null}
      <SectionTitle>Abnormal days over tolerance — all tanks</SectionTitle>
      {report.abnormalRows.length === 0 ? (
        <Text style={styles.emptyMsg}>No abnormal variance days in this period.</Text>
      ) : (
        <PTable
          cols={REG_COLS}
          rows={[
            ...report.abnormalRows.map(dayRow),
            {
              kind: 'subtotal',
              cells: [
                `${report.abnormalRows.length} days over the limit`,
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                { text: num(abnormalNetL, 2, true), color: tone(abnormalNetL) },
                '',
                '',
                '',
              ],
            },
          ]}
        />
      )}
    </React.Fragment>
  );

  const page2 =
    report.days.length > 0 ? (
      <React.Fragment key="p2">
        <SectionTitle>
          {selectedDetailTank
            ? `Daily register — ${selectedDetailTank.tankName} in full`
            : 'Daily register'}
        </SectionTitle>
        <PTable cols={REG_COLS} rows={registerRows(report, selectedDetailTank?.tankId ?? null)} />
      </React.Fragment>
    ) : null;

  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        ...ctx,
        title: 'FUEL TANK STOCK & VARIATION REGISTER',
        subtitle:
          'Per tank, per day: book stock against the closing dip, and the Variance judged against per-product tolerance of the litres sold.',
        filters: [
          { label: 'Period', value: period },
          { label: 'Tank', value: filterLabels?.tank ?? 'All tanks' },
          { label: 'Fuel', value: filterLabels?.fuel ?? 'All fuels' },
          { label: 'Limit', value: limitLabel },
        ],
        notes,
      }}
      pages={page2 ? [page1, page2] : [page1]}
    />
  );
};
