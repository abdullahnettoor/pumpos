import React from 'react';
import { Document, Page, View, Text, StyleSheet } from '@react-pdf/renderer';
import { formatCalendarDate, unitLabel } from '@pump/shared';
import {
  formatDateTime,
  formatNumber,
  formatPercent,
  formatQuantity,
  formatSignedMoney,
} from '../../utils/format.js';
import { C, s, Kpi, LetterheadBand, type Letterhead } from './shiftSummaryDoc.js';

/*
 * Shared PDF primitives for Phase R reports (#735), ported from the approved
 * report templates with all styles in `StyleSheet.create` and all numbers/dates
 * routed through `utils/format.ts` and `@pump/shared`.
 */

export { C, s, Kpi, LetterheadBand };
export type { Letterhead };

export interface ReportFilterItem {
  label: string;
  value: string;
}

export interface ReportNoteLine {
  text: string;
}

export interface ReportDocFrame {
  title: string;
  subtitle?: string;
  filters: ReportFilterItem[];
  notes: ReportNoteLine[];
  letterhead?: Letterhead;
  stationName?: string;
  showLogo?: boolean;
  paper?: 'A4' | 'LETTER';
  generatedAt: string;
}

export type ReportDocContext = Pick<
  ReportDocFrame,
  'letterhead' | 'stationName' | 'showLogo' | 'paper' | 'generatedAt'
>;

// --- Formatting -------------------------------------------------------------

/** Money without the ₹ (the column header carries it): `1,23,456.50`, `−1,200.00`. */
export const amt = (n: number) => formatSignedMoney(n, { symbol: false });
/** Signed money without the ₹ (`+1,23,456.50`, `−1,200.00`) for change columns. */
export const amtSigned = (n: number) => formatSignedMoney(n, { symbol: false, plus: true });
/** Money with the ₹ (KPIs, notes): `₹1,23,456.50`. */
export const rs = (n: number) => formatSignedMoney(n);
/** Whole rupees with the ₹: `₹1,23,457`. */
export const rs0 = (n: number) => formatSignedMoney(n, { decimals: 0 });
/** A quantity in its unit: `1,234.50 L`, `24 Nos`. */
export const qty = (n: number, unit: string, decimals?: number) =>
  formatQuantity(n, unit, decimals === undefined ? {} : { decimals });
/** A plain grouped number: `1,234.50`; `plus` signs a positive (`+12.40`), negative is `−8.00`. */
export const num = (n: number, decimals = 2, plus = false) => formatNumber(n, { decimals, plus });
/** A percentage: `18.2%`; `plus` signs a change. */
export const pct = (n: number, decimals = 1, plus = false) => formatPercent(n, { decimals, plus });

/** `2026-10-05` → `5 Oct`. */
export const dShort = (iso: string) => formatCalendarDate(iso, { year: 'none' });

/** Format a rate-per-day range (`96.72` or `96.72–98.10`). */
export function formatRateRange(minRate: number | null, maxRate: number | null): string {
  if (minRate === null || maxRate === null) return '—';
  const lo = formatSignedMoney(minRate, { symbol: false });
  const hi = formatSignedMoney(maxRate, { symbol: false });
  return lo === hi ? lo : `${lo}\u2013${hi}`;
}

/** Shared unit label when every item shares one unit, or `null` when mixed. */
export function commonUnit(units: readonly string[]): string | null {
  const unique = [...new Set(units.map((u) => unitLabel(u)))];
  return unique.length === 1 ? unique[0] : null;
}

// --- Table -----------------------------------------------------------------

export type PCol = {
  header: string;
  flex: number;
  align?: 'right' | 'center';
  mono?: boolean;
  strong?: boolean;
};

export type PCell = string | { text: string; color?: string; detail?: string; bold?: boolean };

export type PRow =
  | { kind?: 'row'; cells: PCell[]; highlight?: 'warn' | 'danger' | 'muted' }
  | { kind: 'lead'; cells: PCell[] }
  | { kind: 'group'; label: string; detail?: string }
  | { kind: 'subtotal'; cells: PCell[] }
  | { kind: 'total'; cells: PCell[] };

type ViewStyle = Exclude<React.ComponentProps<typeof View>['style'], unknown[] | undefined>;
type TextStyle = ViewStyle;

const ps = StyleSheet.create({
  page: {
    paddingHorizontal: 28,
  },
  row: { flexDirection: 'row' },
  th: { color: C.white, fontSize: 7, fontWeight: 700, paddingVertical: 4, paddingHorizontal: 4 },
  td: { fontSize: 7.5, paddingVertical: 3, paddingHorizontal: 4, color: C.body },
  tdMono: {
    fontSize: 7.5,
    paddingVertical: 3,
    paddingHorizontal: 4,
    color: C.body,
    fontFamily: 'Geist Mono',
  },
  tdStrong: { fontWeight: 700, color: C.ink },
  tdDetail: {
    fontSize: 6.5,
    color: C.muted,
    paddingHorizontal: 4,
    marginTop: -2,
    paddingBottom: 2,
  },
  alignRight: { textAlign: 'right' },
  alignCenter: { textAlign: 'center' },
  group: {
    fontSize: 7.5,
    fontWeight: 700,
    color: C.green,
    paddingVertical: 4,
    paddingHorizontal: 4,
    letterSpacing: 0.4,
  },
  groupDetail: { color: C.muted, fontWeight: 400 },
  subtotal: { backgroundColor: C.canvas, borderTopWidth: 0.5, borderTopColor: C.line },
  total: { backgroundColor: C.surfaceAlt, borderTopWidth: 1, borderTopColor: C.green },
  warn: { backgroundColor: C.warnBg },
  danger: { backgroundColor: C.dangerBg },
  filterBox: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderWidth: 0.5,
    borderColor: C.line,
    borderRadius: 5,
    paddingVertical: 5,
    paddingHorizontal: 8,
    marginTop: 8,
    gap: 4,
  },
  filterItem: { flexDirection: 'row', marginRight: 10 },
  filterTitle: { fontSize: 7, color: C.muted, marginRight: 6, fontWeight: 700, letterSpacing: 0.6 },
  filterLabel: { fontSize: 7, color: C.muted, marginRight: 3 },
  filterVal: { fontSize: 7, color: C.ink, fontWeight: 700 },
  notes: {
    marginTop: 14,
    borderTopWidth: 0.5,
    borderTopColor: C.line,
    paddingTop: 6,
  },
  notesTitle: { fontSize: 7, color: C.muted, fontWeight: 700, letterSpacing: 0.8, marginBottom: 3 },
  note: { fontSize: 7, color: C.body, marginTop: 1.5, lineHeight: 1.35 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionTitle: { marginTop: 14, marginBottom: 5 },
  kpiStrip: { marginTop: 10 },
  subtitle: { marginTop: 5 },
  columns: { flexDirection: 'row', gap: 14 },
  column: { flex: 1 },
});

const flexCache = new Map<number, ViewStyle>();
function colBoxStyle(flex: number): ViewStyle {
  let cached = flexCache.get(flex);
  if (!cached) {
    cached = StyleSheet.create({ c: { flexGrow: flex, flexShrink: 1, flexBasis: 0 } }).c;
    flexCache.set(flex, cached);
  }
  return cached;
}

const colorCache = new Map<string, TextStyle>();
function textColorStyle(color: string): TextStyle {
  let cached = colorCache.get(color);
  if (!cached) {
    cached = StyleSheet.create({ c: { color } }).c;
    colorCache.set(color, cached);
  }
  return cached;
}

const cellOf = (c: PCell) => (typeof c === 'string' ? { text: c } : c);
const alignStyle = (col: PCol) =>
  col.align === 'right' ? ps.alignRight : col.align === 'center' ? ps.alignCenter : undefined;

const CellView = ({ col, cell, bold }: { col: PCol; cell: PCell; bold?: boolean }) => {
  const c = cellOf(cell);
  const textStyles: TextStyle[] = [col.mono ? ps.tdMono : ps.td];
  const a = alignStyle(col);
  if (a) textStyles.push(a);
  if (bold || c.bold || col.strong) textStyles.push(ps.tdStrong);
  if (c.color) textStyles.push(textColorStyle(c.color));

  return (
    <View style={colBoxStyle(col.flex)}>
      <Text style={textStyles}>{c.text}</Text>
      {c.detail ? <Text style={a ? [ps.tdDetail, a] : ps.tdDetail}>{c.detail}</Text> : null}
    </View>
  );
};

const spanCount = (cells: PCell[]) => {
  let n = 1;
  while (n < cells.length - 1 && !cellOf(cells[n]).text) n++;
  return n;
};

const SpannedRow = ({
  cols,
  cells,
  rowStyle,
}: {
  cols: PCol[];
  cells: PCell[];
  rowStyle: ViewStyle;
}) => {
  const n = spanCount(cells);
  const labelCol: PCol = { header: '', flex: cols.slice(0, n).reduce((a, c) => a + c.flex, 0) };
  return (
    <View wrap={false} style={[ps.row, rowStyle]}>
      <CellView col={labelCol} cell={cells[0]} bold />
      {cells.slice(n).map((cell, i) => (
        <CellView key={i} col={cols[n + i]} cell={cell} bold />
      ))}
    </View>
  );
};

export const PTable = ({ cols, rows }: { cols: PCol[]; rows: PRow[] }) => {
  const stripe: boolean[] = [];
  let n = 0;
  for (const r of rows) {
    if (r.kind === 'group') n = 0;
    stripe.push(!r.kind || r.kind === 'row' ? n++ % 2 === 1 : false);
  }
  return (
    <View>
      <View style={[ps.row, s.thRow]} fixed minPresenceAhead={30}>
        {cols.map((c, i) => {
          const a = alignStyle(c);
          return (
            <View key={i} style={colBoxStyle(c.flex)}>
              <Text style={a ? [ps.th, a] : ps.th}>{c.header}</Text>
            </View>
          );
        })}
      </View>
      {rows.map((r, i) => {
        if (r.kind === 'group') {
          return (
            <View key={i} wrap={false} minPresenceAhead={24} style={ps.row}>
              <Text style={ps.group}>
                {r.label.toUpperCase()}
                {r.detail ? <Text style={ps.groupDetail}>{`  ${r.detail}`}</Text> : null}
              </Text>
            </View>
          );
        }
        if (r.kind === 'subtotal') {
          return <SpannedRow key={i} cols={cols} cells={r.cells} rowStyle={ps.subtotal} />;
        }
        if (r.kind === 'total') {
          return <SpannedRow key={i} cols={cols} cells={r.cells} rowStyle={ps.total} />;
        }
        if (r.kind === 'lead') {
          return <SpannedRow key={i} cols={cols} cells={r.cells} rowStyle={ps.subtotal} />;
        }
        const tint =
          r.highlight === 'warn'
            ? ps.warn
            : r.highlight === 'danger'
              ? ps.danger
              : stripe[i]
                ? s.zebra
                : undefined;
        return (
          <View key={i} wrap={false} style={tint ? [ps.row, tint] : ps.row}>
            {r.cells.map((cell, ci) => (
              <CellView
                key={ci}
                col={cols[ci]}
                cell={r.highlight === 'muted' ? { ...cellOf(cell), color: C.faint } : cell}
              />
            ))}
          </View>
        );
      })}
    </View>
  );
};

// --- Frame -----------------------------------------------------------------

export const SectionTitle = ({ children }: { children: string }) => (
  <View style={ps.sectionRow} wrap={false} minPresenceAhead={60}>
    <Text style={[s.h2, ps.sectionTitle]}>{children.toUpperCase()}</Text>
  </View>
);

export const KpiStrip = ({ items }: { items: { l: string; v: string; c?: string }[] }) => (
  <View style={[s.kpiRow, ps.kpiStrip]}>
    {items.map((k) => (
      <Kpi key={k.l} l={k.l} v={k.v} c={k.c} />
    ))}
  </View>
);

export const FilterBand = ({ filters }: { filters: ReportFilterItem[] }) => (
  <View style={ps.filterBox}>
    <Text style={ps.filterTitle}>FILTERS</Text>
    {filters.map((f) => (
      <View key={f.label} style={ps.filterItem}>
        <Text style={ps.filterLabel}>{f.label}</Text>
        <Text style={ps.filterVal}>{f.value}</Text>
      </View>
    ))}
  </View>
);

export const NotesBlock = ({ notes }: { notes: ReportNoteLine[] }) => (
  <View style={ps.notes} wrap={false}>
    <Text style={ps.notesTitle}>DATA SOURCE & NOTES</Text>
    {notes.map((n, i) => (
      <Text key={i} style={ps.note}>
        {'\u2022  '}
        {n.text}
      </Text>
    ))}
  </View>
);

const Header = ({ frame }: { frame: ReportDocFrame }) => (
  <View>
    <LetterheadBand
      title={frame.title}
      stationName={frame.stationName}
      letterhead={frame.letterhead}
      showLogo={frame.showLogo ?? true}
    />
    {frame.subtitle ? <Text style={[s.sub, ps.subtitle]}>{frame.subtitle}</Text> : null}
    <FilterBand filters={frame.filters} />
  </View>
);

const Footer = ({ frame }: { frame: ReportDocFrame }) => (
  <View style={s.foot} fixed>
    <Text>{`Generated by PumpOS \u2022 Generated ${formatDateTime(frame.generatedAt)}`}</Text>
    <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} / ${totalPages}`} />
  </View>
);

export const ReportDoc = ({
  frame,
  orientation = 'portrait',
  pages,
}: {
  frame: ReportDocFrame;
  orientation?: 'portrait' | 'landscape';
  pages: React.ReactNode[];
}) => (
  <Document title={frame.title} author="PumpOS" producer="PumpOS">
    {pages.map((body, i) => (
      <Page key={i} size={frame.paper ?? 'A4'} orientation={orientation} style={[s.page, ps.page]}>
        <Header frame={frame} />
        {body}
        {i === pages.length - 1 ? <NotesBlock notes={frame.notes} /> : null}
        <Footer frame={frame} />
      </Page>
    ))}
  </Document>
);

export const Columns = ({ children }: { children: React.ReactNode }) => (
  <View style={ps.columns}>{children}</View>
);

export const Column = ({ children, flex = 1 }: { children: React.ReactNode; flex?: number }) => (
  <View style={[ps.column, { flex }]}>{children}</View>
);
