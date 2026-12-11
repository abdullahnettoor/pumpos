import React, { useMemo, useState } from 'react';
import { countOf } from '../../utils/ledgerWindow.js';
import type { AttendantHandoverReport, AttendantReportEntry } from '@pump/shared';
import { ATTENDANT_REPORT_CAPABILITY } from '@pump/shared';
import { useAttendantHandoverReport } from '../../query/hooks.js';
import { computeRange } from '../../pump-ds/date-range/index.js';
import type { DateRange } from '../../pump-ds/date-range/index.js';
import { formatVariance } from '../../utils/variance.js';
import { formatBusinessDate } from '../../utils/format.js';
import {
  DataSection,
  EmptyState,
  ExportMenu,
  Icon,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  SectionHeader,
  Select,
  VarianceChip,
  type TableColumn,
  type TotalRow,
} from '../../pump-ds/index.js';
import { InfoTip } from '../primitives/InfoTip.js';
import { attendantTotals } from './totals/reportTotals.js';
import { ReportRangeBar } from './ReportRangeBar.js';
import { CapabilityRoute } from '../../access/CapabilityGate.js';
import { generateAttendantReportPdf } from '../../services/reports/generate.js';
import { useRunTask } from '../../utils/runTask.js';
import { AttendantDetailDrawer } from './attendant/AttendantDetailDrawer.js';
import { ATTENDANT_COLUMNS, varianceAlert } from './attendant/attendantColumns.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import type { PdfOutput } from '../../services/exportPdf.js';
import { generateAttendantVariancePdf } from '../../services/reports/attendantVariancePdf.js';
import {
  toAttendantVarianceGroups,
  type AttendantVarianceLine,
} from '../../services/reports/attendantVarianceModel.js';

export interface AttendantHandoverReportPanelProps {
  selectedStation: { id: string; name?: string; settings?: Record<string, unknown> } | null;
}

/** Every figure comes from closed shifts; an open shift is not in the report yet. */
// Variance is not added up across attendants (see ATTENDANT_COLUMNS).
const TOTAL_ROW: TotalRow = { label: 'Total excl. variance' };

type AttendantVarianceCsvRow = AttendantVarianceLine & { attendant: string };

const VARIANCE_CSV_COLUMNS: CsvColumn<AttendantVarianceCsvRow>[] = [
  { header: 'Attendant', value: (row) => row.attendant },
  { header: 'Date', value: (row) => row.date },
  { header: 'Shift', value: (row) => row.shift },
  { header: 'DU', value: (row) => row.du },
  { header: 'Expected (₹)', value: (row) => row.expected },
  { header: 'Declared (₹)', value: (row) => row.declared },
  { header: 'Variance (₹)', value: (row) => row.variance },
];

const VARIANCE_DETAIL_COLUMNS: TableColumn<AttendantVarianceCsvRow>[] = [
  {
    id: 'attendant',
    header: 'Attendant',
    kind: 'text',
    emphasis: true,
    value: (row) => row.attendant,
  },
  { id: 'date', header: 'Date', kind: 'text', value: (row) => formatBusinessDate(row.date) },
  { id: 'shift', header: 'Shift', kind: 'text', value: (row) => row.shift },
  { id: 'du', header: 'DU', kind: 'text', value: (row) => row.du },
  { id: 'expected', header: 'Expected', kind: 'money', value: (row) => row.expected },
  { id: 'declared', header: 'Declared', kind: 'money', value: (row) => row.declared },
  {
    id: 'variance',
    header: 'Variance',
    kind: 'money',
    value: (row) => row.variance,
    cell: (row) => <VarianceChip amount={row.variance} size="md" />,
  },
];

/**
 * Attendant Handover Report — per-Attendant accountability across a
 * Business-Date range. One row per Attendant, composed from the Handovers of
 * that station's CLOSED Shifts, so every figure is final.
 *
 * Layout A (#567): the range bar drives the tiles and the list below it. The
 * list's total row carries the money columns; the tiles carry what the table
 * does not total (the head count, and the net variance beside who was short).
 *
 * Gated on the `reports.attendant` Product Capability; the server re-checks it
 * on every request, so this component assumes nothing about entitlement.
 */
const AttendantHandoverReportBody: React.FC<AttendantHandoverReportPanelProps> = ({
  selectedStation,
}) => {
  const settings = (selectedStation?.settings ?? {}) as {
    timezone?: string;
    business_day_starts_at?: string;
  };
  const clock = { timeZone: settings.timezone, dayStartsAt: settings.business_day_starts_at };
  const runTask = useRunTask();
  const [range, setRange] = useState<DateRange>(() => computeRange('this-month', clock));
  const [attendantId, setAttendantId] = useState<string>('');
  const [duId, setDuId] = useState<string>('');
  const [nonZeroOnly, setNonZeroOnly] = useState(true);
  const [openAttendantId, setOpenAttendantId] = useState<string | null>(null);
  const stationId = selectedStation?.id;

  const fullReportQ = useAttendantHandoverReport({
    stationId,
    from: range.from,
    to: range.to,
  });
  const reportQ = useAttendantHandoverReport({
    stationId,
    from: range.from,
    to: range.to,
    attendantId: attendantId || undefined,
    duId: duId || undefined,
    nonZeroOnly,
  });
  const fullReport: AttendantHandoverReport | undefined = fullReportQ.data;
  const report: AttendantHandoverReport | undefined = reportQ.data;

  // One unfiltered read owns the Attendant/DU pickers. The second read owns
  // filtered totals/detail, so choosing a DU cannot remove other DUs from the
  // picker or make the options unstable.
  const allAttendants = useMemo(() => fullReport?.attendants ?? [], [fullReport]);
  const duOptions = useMemo(() => {
    const options = new Map<string, string>();
    for (const attendant of allAttendants) {
      for (const shift of attendant.shifts) {
        for (const dispenser of shift.dispensers) options.set(dispenser.duId, dispenser.duName);
      }
    }
    return [...options.entries()].map(([value, label]) => ({ value, label }));
  }, [allAttendants]);
  const attendants = useMemo(() => report?.attendants ?? [], [report]);

  const totals = useMemo(() => attendantTotals(attendants), [attendants]);
  const varianceGroups = useMemo(
    () => toAttendantVarianceGroups(attendants, nonZeroOnly),
    [attendants, nonZeroOnly],
  );
  const varianceLines = useMemo(
    () =>
      varianceGroups.flatMap((group) =>
        group.lines.map((line) => ({ ...line, attendant: group.attendant })),
      ),
    [varianceGroups],
  );
  const varianceSummary = useMemo(() => {
    const short = varianceLines.reduce(
      (sum, line) => sum + (line.variance < 0 ? line.variance : 0),
      0,
    );
    const excess = varianceLines.reduce(
      (sum, line) => sum + (line.variance > 0 ? line.variance : 0),
      0,
    );
    return {
      short,
      excess,
      net: short + excess,
      shortDrawers: varianceLines.filter((line) => line.variance < 0).length,
    };
  }, [varianceLines]);

  const exportVarianceCsv = () => {
    if (!report) return;
    runTask(
      exportCsv(
        VARIANCE_CSV_COLUMNS,
        varianceLines,
        `Attendant_Cash_Variance_${range.from}_${range.to}`,
      ),
      'Could not export the attendant cash variance report.',
    );
  };

  const exportVariancePdf = (output: PdfOutput) => {
    if (!report) return;
    runTask(
      generateAttendantVariancePdf(
        selectedStation,
        report,
        varianceGroups,
        {
          period: `${range.from} to ${range.to}`,
          attendant: attendantId
            ? (allAttendants.find((a) => a.attendantId === attendantId)?.attendantName ??
              attendantId)
            : 'All',
          du: duId ? (duOptions.find((du) => du.value === duId)?.label ?? duId) : 'All',
          nonZeroOnly: nonZeroOnly ? 'Yes' : 'No',
        },
        output,
      ),
      output === 'print'
        ? 'Could not print the attendant cash variance report.'
        : 'Could not export the attendant cash variance report.',
    );
  };

  const openAttendant = attendants.find((a) => a.attendantId === openAttendantId) ?? null;

  // Only reachable over a loaded report, so the statement always carries the
  // instant its figures were composed.
  const exportStatement = (entry: AttendantReportEntry | null) => {
    if (!entry || !report) return;
    runTask(
      generateAttendantReportPdf(selectedStation, entry, {
        from: range.from,
        to: range.to,
        generatedAt: report.generatedAt,
      }),
      'Could not export the attendant statement.',
    );
  };

  if (!selectedStation) {
    return (
      <p className="m-0 p-6 text-[13px] text-ink-muted">
        Please select a station to view the attendant handover report.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ReportRangeBar
        value={range}
        onChange={setRange}
        clock={clock}
        filters={
          <>
            <Select
              inputSize="sm"
              className="h-8 min-w-[180px]"
              value={attendantId}
              onChange={(e) => setAttendantId(e.target.value)}
              aria-label="Filter by attendant"
            >
              <option value="">All attendants</option>
              {allAttendants.map((a) => (
                <option key={a.attendantId} value={a.attendantId}>
                  {a.attendantName}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              className="h-8 min-w-[160px]"
              value={duId}
              onChange={(e) => setDuId(e.target.value)}
              aria-label="Filter by DU"
            >
              <option value="">All DUs</option>
              {duOptions.map((du) => (
                <option key={du.value} value={du.value}>
                  {du.label}
                </option>
              ))}
            </Select>
            <label className="flex h-8 items-center gap-2 whitespace-nowrap text-[12px] text-ink-muted">
              <input
                type="checkbox"
                checked={nonZeroOnly}
                onChange={(e) => setNonZeroOnly(e.target.checked)}
                className="h-4 w-4 accent-brand"
              />
              Non-zero only
            </label>
          </>
        }
        exportMenu={
          <ExportMenu
            onPdf={() => exportVariancePdf('save')}
            onCsv={exportVarianceCsv}
            onPrint={() => exportVariancePdf('print')}
            disabled={!report || varianceLines.length === 0}
            aria-label="Export attendant cash variance report"
          />
        }
        info={
          <InfoTip label="About attendant handovers" placement="bottom">
            Closed shifts only. Sales components are listed separately — fuel expected is metered,
            not a grand total. Open an attendant to see their shifts and export their statement.
          </InfoTip>
        }
      />

      <DataSection title="Attendant totals" query={reportQ} shape="cards" placeholderHeight={90}>
        <KpiStrip columns="auto">
          <KpiTile
            label="Attendants"
            value={String(attendants.length)}
            hint={`${countOf(totals.shifts, 'shift', 'shifts')} closed`}
          />
          <KpiTile
            label="Net variance"
            value={formatVariance(varianceSummary.net, 'cash').text}
            alert={varianceAlert(varianceSummary.net)}
            hint={`${varianceSummary.shortDrawers} short`}
          />
          <KpiTile
            label="Total short"
            value={formatVariance(varianceSummary.short, 'cash').text}
            alert={varianceAlert(varianceSummary.short)}
          />
          <KpiTile
            label="Total excess"
            value={formatVariance(varianceSummary.excess, 'cash').text}
            alert={varianceAlert(varianceSummary.excess)}
          />
        </KpiStrip>
      </DataSection>

      <section className="flex flex-col gap-2">
        <SectionHeader title="Attendant handovers" />
        <DataSection
          title="Attendant handovers"
          query={reportQ}
          placeholderHeight={160}
          flush
          isEmpty={attendants.length === 0}
          empty={
            <div className="p-3">
              <EmptyState
                compact
                icon={<Icon name="users" size="md" />}
                title="No handovers in this period"
                description="Attendant handovers appear here once their shift is closed."
              />
            </div>
          }
        >
          <InteractiveTable
            bare
            dense
            columns={ATTENDANT_COLUMNS}
            rows={attendants}
            rowKey={(a) => a.attendantId}
            totalRow={TOTAL_ROW}
            title="attendant handovers"
            onRowClick={(a) => setOpenAttendantId(a.attendantId)}
            rowLabel={(a) => `${a.attendantName} handovers`}
          />
        </DataSection>
      </section>

      <section className="flex flex-col gap-2">
        <SectionHeader title="Drawer variance detail" />
        <DataSection
          title="Drawer variance detail"
          query={reportQ}
          placeholderHeight={160}
          flush
          isEmpty={varianceLines.length === 0}
          empty={
            <div className="p-3">
              <EmptyState
                compact
                icon={<Icon name="clipboard" size="md" />}
                title={nonZeroOnly ? 'No non-zero Drawer variances' : 'No Handover Drawers'}
                description="Drawer variance lines appear after a closed Shift is handed over."
              />
            </div>
          }
        >
          <InteractiveTable
            bare
            dense
            columns={VARIANCE_DETAIL_COLUMNS}
            rows={varianceLines}
            rowKey={(row, index) => `${row.attendant}-${row.date}-${row.shift}-${row.du}-${index}`}
            title="drawer variance detail"
          />
        </DataSection>
      </section>

      <AttendantDetailDrawer
        attendant={openAttendant}
        range={range}
        onClose={() => setOpenAttendantId(null)}
        onExport={() => exportStatement(openAttendant)}
      />
    </div>
  );
};

/** The report as the locked-feature screen names it (#605). */
export const ATTENDANT_REPORT_FEATURE = {
  title: 'Attendant Handover Report',
  description: 'Each attendant’s handovers, cash and variance over a date range.',
};

/**
 * An Organization without the capability gets the locked-feature screen
 * rather than silence — the server refuses the request regardless.
 */
export const AttendantHandoverReportPanel: React.FC<AttendantHandoverReportPanelProps> = (
  props,
) => (
  <CapabilityRoute capability={ATTENDANT_REPORT_CAPABILITY} feature={ATTENDANT_REPORT_FEATURE}>
    <AttendantHandoverReportBody {...props} />
  </CapabilityRoute>
);
