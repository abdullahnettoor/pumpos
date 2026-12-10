import React from 'react';
import {
  Circle,
  Line,
  Polyline,
  Svg,
  Text as PdfSvgText,
  View,
  Text,
  StyleSheet,
} from '@react-pdf/renderer';
import type { DailyDebtorsPayablesPoint } from '@pump/shared';
import { C, dShort, rs0 } from './reportDocKit.js';

// react-pdf renders font props on SVG <Text> but its types omit them.
const SvgText = PdfSvgText as unknown as React.FC<
  React.ComponentProps<typeof PdfSvgText> & { fontSize?: number; fontFamily?: string }
>;

const cs = StyleSheet.create({
  card: {
    borderWidth: 0.5,
    borderColor: C.line,
    borderRadius: 5,
    padding: 8,
    marginTop: 4,
    backgroundColor: C.white,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  title: { fontSize: 7.5, fontWeight: 700, color: C.ink },
  sub: { fontSize: 6.5, color: C.muted, marginTop: 1 },
  legend: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  lineSwatch: { width: 10, height: 2, borderRadius: 1 },
  legendText: { fontSize: 6.5, color: C.body },
});

const DEBTOR_INK = '#1E3A5F';

/** Dual line chart comparing daily closing receivables against supplier payables (PDF). */
export const DebtorsPayablesChart = ({
  title,
  subtitle,
  points,
  width = 770,
  height = 136,
}: {
  title: string;
  subtitle?: string;
  points: DailyDebtorsPayablesPoint[];
  width?: number;
  height?: number;
}) => {
  if (points.length === 0) return null;

  const padL = 52;
  const padR = 16;
  const padT = 12;
  const padB = 20;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const vals = points.flatMap((p) => [p.debtors, p.payables]);
  const rawMax = Math.max(10000, ...vals);
  const rawMin = Math.min(0, ...vals);
  const maxVal = Math.ceil(rawMax / 100000) * 100000;
  const minVal = Math.floor(rawMin / 100000) * 100000;
  const span = Math.max(1, maxVal - minVal);

  const xAt = (i: number) => padL + (points.length <= 1 ? 0 : (i / (points.length - 1)) * plotW);
  const yAt = (v: number) => padT + ((maxVal - v) / span) * plotH;

  const coord = (n: number) => Math.round(n * 10) / 10;
  const debtorLine = points.map((p, i) => `${coord(xAt(i))},${coord(yAt(p.debtors))}`).join(' ');
  const payableLine = points.map((p, i) => `${coord(xAt(i))},${coord(yAt(p.payables))}`).join(' ');

  const ticks = 4;
  const yTicks = Array.from({ length: ticks + 1 }, (_, i) => minVal + (span * i) / ticks);
  const last = points[points.length - 1];

  return (
    <View style={cs.card} wrap={false}>
      <View style={cs.header}>
        <View>
          <Text style={cs.title}>{title}</Text>
          {subtitle ? <Text style={cs.sub}>{subtitle}</Text> : null}
        </View>
        <View style={cs.legend}>
          <View style={cs.legendItem}>
            <View style={[cs.lineSwatch, { backgroundColor: DEBTOR_INK }]} />
            <Text style={cs.legendText}>{`Debtors (${last ? rs0(last.debtors) : '—'})`}</Text>
          </View>
          <View style={cs.legendItem}>
            <View style={[cs.lineSwatch, { backgroundColor: C.success }]} />
            <Text style={cs.legendText}>{`Payables (${last ? rs0(last.payables) : '—'})`}</Text>
          </View>
        </View>
      </View>

      <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {yTicks.map((t, i) => {
          const y = yAt(t);
          return (
            <React.Fragment key={i}>
              <Line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke={t === 0 ? C.muted : C.line}
                strokeWidth={t === 0 ? 0.8 : 0.4}
              />
              <SvgText
                x={padL - 5}
                y={y + 2.5}
                fill={C.muted}
                fontSize={6}
                fontFamily="Geist Mono"
                textAnchor="end"
              >
                {rs0(Math.round(t))}
              </SvgText>
            </React.Fragment>
          );
        })}

        <Polyline points={payableLine} fill="none" stroke={C.success} strokeWidth={1.6} />
        <Polyline points={debtorLine} fill="none" stroke={DEBTOR_INK} strokeWidth={1.6} />

        {last ? (
          <>
            <Circle cx={xAt(points.length - 1)} cy={yAt(last.debtors)} r={2.5} fill={DEBTOR_INK} />
            <Circle cx={xAt(points.length - 1)} cy={yAt(last.payables)} r={2.5} fill={C.success} />
          </>
        ) : null}

        {points.map((p, i) =>
          i === 0 || i === points.length - 1 || (i + 1) % 5 === 0 ? (
            <SvgText
              key={`x-${p.date}`}
              x={xAt(i)}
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
