import React from 'react';
import {
  Circle,
  Line,
  Polyline,
  Rect,
  Svg,
  Text as PdfSvgText,
  View,
  Text,
  StyleSheet,
} from '@react-pdf/renderer';
import { C, dShort, numSigned, rs0 } from './shared.js';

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
  swatch: { width: 7, height: 7, borderRadius: 1.5 },
  lineSwatch: { width: 10, height: 2, borderRadius: 1 },
  legendText: { fontSize: 6.5, color: C.body },
});

const CUMULATIVE_INK = '#1E3A5F';
const DEBTOR_INK = '#B4642B';

export interface StockVariationPoint {
  date: string;
  /** Daily variance in litres: actual − expected (negative = loss, positive = excess). */
  varianceL: number;
  /** True when |variance| exceeds the product/tank tolerance. */
  abnormal: boolean;
}

/**
 * Daily Stock Variation Graph:
 * - Red bars for loss, green bars for excess
 * - Highlighted abnormal days (exceeding tolerance, possible tank leakage)
 * - Overlaid cumulative variance line to expose growing losses
 */
export const StockVariationChart = ({
  title,
  subtitle,
  points,
  width = 770,
  height = 148,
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
    .map((_, i) => `${(padL + i * step + step / 2).toFixed(1)},${yCum(cumulative[i]).toFixed(1)}`)
    .join(' ');

  const leftTicks = [dailyMax, Math.round(dailyMax / 2), 0, -Math.round(dailyMax / 2), -dailyMax];
  const rightTicks = [cHi, (cHi + cLo) / 2, cLo];

  return (
    <View style={cs.card} wrap={false}>
      <View style={cs.header}>
        <View>
          <Text style={cs.title}>{title}</Text>
          {subtitle ? <Text style={cs.sub}>{subtitle}</Text> : null}
        </View>
        <View style={cs.legend}>
          <View style={cs.legendItem}>
            <View style={[cs.swatch, { backgroundColor: C.danger }]} />
            <Text style={cs.legendText}>Loss (L)</Text>
          </View>
          <View style={cs.legendItem}>
            <View style={[cs.swatch, { backgroundColor: C.success }]} />
            <Text style={cs.legendText}>Excess (L)</Text>
          </View>
          <View style={cs.legendItem}>
            <View style={[cs.lineSwatch, { backgroundColor: CUMULATIVE_INK }]} />
            <Text style={cs.legendText}>Cumulative (L)</Text>
          </View>
          <View style={cs.legendItem}>
            <View
              style={[
                cs.swatch,
                { backgroundColor: '#F6E3E0', borderWidth: 0.5, borderColor: C.danger },
              ]}
            />
            <Text style={cs.legendText}>Abnormal day</Text>
          </View>
        </View>
      </View>

      <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        {/* Horizontal gridlines + left Y axis (daily L) */}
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
                {t === 0 ? '0' : numSigned(t, 0)}
              </SvgText>
            </React.Fragment>
          );
        })}

        {/* Right Y axis (cumulative L) */}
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
              {`${numSigned(Math.round(t), 0)} L`}
            </SvgText>
          );
        })}

        {/* Abnormal day vertical highlight bands */}
        {points.map((p, i) =>
          p.abnormal ? (
            <Rect
              key={`ab-${p.date}`}
              x={padL + i * step + 1}
              y={padT}
              width={Math.max(4, step - 2)}
              height={plotH}
              fill="#F6E3E0"
            />
          ) : null,
        )}

        {/* Daily variance bars */}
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

        {/* Cumulative variance line */}
        <Polyline points={cumPolyline} fill="none" stroke={CUMULATIVE_INK} strokeWidth={1.3} />

        {/* Highlight markers on abnormal days */}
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

        {/* X axis date ticks */}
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

export interface DebtorsPayablesPoint {
  date: string;
  debtors: number;
  payables: number;
}

/**
 * Daily Debtors vs Payables Graph:
 * Dual line chart comparing daily closing receivables against supplier payables.
 */
export const DebtorsPayablesChart = ({
  title,
  subtitle,
  points,
  width = 770,
  height = 136,
}: {
  title: string;
  subtitle?: string;
  points: DebtorsPayablesPoint[];
  width?: number;
  height?: number;
}) => {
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

  const debtorLine = points
    .map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.debtors).toFixed(1)}`)
    .join(' ');
  const payableLine = points
    .map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.payables).toFixed(1)}`)
    .join(' ');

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
            <View style={[cs.lineSwatch, { backgroundColor: C.green }]} />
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

        <Polyline points={payableLine} fill="none" stroke={C.green} strokeWidth={1.6} />
        <Polyline points={debtorLine} fill="none" stroke={DEBTOR_INK} strokeWidth={1.6} />

        {last ? (
          <>
            <Circle cx={xAt(points.length - 1)} cy={yAt(last.debtors)} r={2.5} fill={DEBTOR_INK} />
            <Circle cx={xAt(points.length - 1)} cy={yAt(last.payables)} r={2.5} fill={C.green} />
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
