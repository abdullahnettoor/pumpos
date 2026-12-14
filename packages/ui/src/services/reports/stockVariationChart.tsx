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
import { round2, type StockStatementVariationPoint } from '@pump/shared';
import { C, dShort, num } from './reportDocKit.js';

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
  swatchAbnormal: {
    width: 7,
    height: 7,
    borderRadius: 1.5,
    backgroundColor: '#F6E3E0',
    borderWidth: 0.5,
    borderColor: C.danger,
  },
  swatchDanger: { backgroundColor: C.danger },
  swatchSuccess: { backgroundColor: C.success },
  lineSwatch: { width: 10, height: 2, borderRadius: 1, backgroundColor: '#1E3A5F' },
  legendText: { fontSize: 6.5, color: C.body },
});

const CUMULATIVE_INK = '#1E3A5F';

/**
 * Daily Stock Variation Graph (PDF):
 * - Red bars for loss, green bars for excess
 * - Highlighted abnormal days (exceeding tolerance, possible tank leakage)
 * - Overlaid cumulative variance line to expose growing losses
 */
export const StockVariationChart = ({
  title,
  subtitle,
  unit,
  points,
  width = 770,
  height = 148,
}: {
  title: string;
  subtitle?: string;
  unit: string;
  points: StockStatementVariationPoint[];
  width?: number;
  height?: number;
}) => {
  if (points.length === 0) return null;

  const padL = 38;
  const padR = 48;
  const padT = 12;
  const padB = 20;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const cumulative: number[] = [];
  for (const p of points) {
    const prev = cumulative.at(-1) ?? 0;
    cumulative.push(round2(prev + p.variance));
  }

  const maxDaily = Math.max(10, ...points.map((p) => Math.abs(p.variance)));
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
    .map((_, i) => `${(padL + i * step + step / 2).toFixed(1)},${yCum(cumulative[i]).toFixed(1)}`) // domain-allow: local-format SVG coordinates describe geometry, not report values.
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
            <View style={[cs.swatch, cs.swatchDanger]} />
            <Text style={cs.legendText}>{`Loss (${unit})`}</Text>
          </View>
          <View style={cs.legendItem}>
            <View style={[cs.swatch, cs.swatchSuccess]} />
            <Text style={cs.legendText}>{`Excess (${unit})`}</Text>
          </View>
          <View style={cs.legendItem}>
            <View style={cs.lineSwatch} />
            <Text style={cs.legendText}>{`Cumulative (${unit})`}</Text>
          </View>
          <View style={cs.legendItem}>
            <View style={cs.swatchAbnormal} />
            <Text style={cs.legendText}>Abnormal day</Text>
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
              {`${num(Math.round(t), 0, true)} ${unit}`}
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
              fill="#F6E3E0"
            />
          ) : null,
        )}

        {points.map((p, i) => {
          const cx = padL + i * step + (step - barW) / 2;
          const yVal = yDaily(p.variance);
          const barY = p.variance >= 0 ? yVal : yZero;
          const barH = Math.max(1, Math.abs(yVal - yZero));
          return (
            <Rect
              key={p.date}
              x={cx}
              y={barY}
              width={barW}
              height={barH}
              fill={p.variance < 0 ? C.danger : C.success}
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
