import React, { useMemo, useRef, useState } from 'react';
import {
  VARIANCE_REASONS,
  autoStockRemark,
  resolveBusinessDate,
  type StockRemark,
} from '@pump/shared';
import {
  Button,
  Chip,
  DataSection,
  DatePickerButton,
  EmptyState,
  Icon,
  InteractiveTable,
  SectionHeader,
  type ChipTone,
  type TableColumn,
} from '../../pump-ds/index.js';
import { CloudTransactionService, type DailyTankDipRow } from '../../services/cloud.js';
import { useDailyTankDips, useInvalidateOperational } from '../../query/hooks.js';
import {
  isAmbiguousMutationError,
  resolveStockCountRequestIdentity,
  type StockCountRequestIdentity,
} from '../../query/stockCountMutation.js';
import { formatQuantity } from '../../utils/format.js';
import { formatStockVariance } from '../../utils/variance.js';
import { useRunTask } from '../../utils/runTask.js';
import { Banner } from '../primitives/Banner.js';
import { NumberInput, Select } from '../primitives/Field.js';

const txService = new CloudTransactionService();

export interface DailyDipEntryViewProps {
  stationId: string;
  clock: { timeZone?: string; dayStartsAt?: string };
  canRecord: boolean;
}

interface TankDraft {
  actual: string;
  reason: string;
  dirty: boolean;
}

const REMARK_TONE: Record<StockRemark, ChipTone> = {
  Loss: 'danger',
  'Evaporation Loss': 'warning',
  Excess: 'warning',
  OK: 'success',
};

function parseNonNegative(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Daily dip entry grid (B3, #729): every active tank for one Business Day with
 * opening, receipts, sales, expected, inline dip entry, live variance,
 * auto-remark, and fixed variance reason. Writes `POST /transactions/inventory/count`.
 */
export const DailyDipEntryView: React.FC<DailyDipEntryViewProps> = ({
  stationId,
  clock,
  canRecord,
}) => {
  const invalidateOperational = useInvalidateOperational();
  const runTask = useRunTask();

  const [currentBusinessDate] = useState(() =>
    resolveBusinessDate({
      now: new Date(),
      timeZone: clock.timeZone,
      dayStartsAt: clock.dayStartsAt,
    }),
  );

  const [selectedDate, setSelectedDate] = useState(currentBusinessDate);
  const dipsQ = useDailyTankDips(stationId, selectedDate);
  const data = dipsQ.data;
  const tanks = useMemo(() => data?.tanks ?? [], [data?.tanks]);
  const isClosedDay = data?.businessDayStatus === 'CLOSED';
  const editable = canRecord && !isClosedDay;

  const [drafts, setDrafts] = useState<Record<string, TankDraft>>({});
  const [submitting, setSubmitting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [saveWarnings, setSaveWarnings] = useState<string[]>([]);
  const pendingKeysRef = useRef<Record<string, StockCountRequestIdentity>>({});

  const handleDateChange = (nextDate: string) => {
    setSelectedDate(nextDate);
    setDrafts({});
    pendingKeysRef.current = {};
    setSaveError(null);
    setSaveSuccess(null);
    setSaveWarnings([]);
  };

  const draftValuesFor = (row: DailyTankDipRow): TankDraft =>
    drafts[row.tankId] ?? {
      actual: row.latestDip ? String(row.latestDip.actualQuantity) : '',
      reason: row.latestDip?.reason ?? '',
      dirty: false,
    };

  const updateDraft = (
    row: DailyTankDipRow,
    patch: Partial<Pick<TankDraft, 'actual' | 'reason'>>,
  ) => {
    setDrafts((prev) => {
      const current = prev[row.tankId] ?? {
        actual: row.latestDip ? String(row.latestDip.actualQuantity) : '',
        reason: row.latestDip?.reason ?? '',
        dirty: false,
      };
      return {
        ...prev,
        [row.tankId]: {
          ...current,
          ...patch,
          dirty: true,
        },
      };
    });
    setSaveError(null);
    setSaveSuccess(null);
  };

  const dirtyEntries = useMemo(
    () =>
      tanks
        .map((row) => {
          const draft = drafts[row.tankId];
          if (!draft?.dirty) return null;
          const actual = parseNonNegative(draft.actual);
          if (actual === null) return null;
          return { row, actual, reason: draft.reason };
        })
        .filter(
          (entry): entry is { row: DailyTankDipRow; actual: number; reason: string } =>
            entry !== null,
        ),
    [tanks, drafts],
  );

  const handleSave = async () => {
    if (!editable || dirtyEntries.length === 0) return;
    setSubmitting(true);
    setSaveError(null);
    setSaveSuccess(null);
    setSaveWarnings([]);

    const warnings: string[] = [];
    let savedCount = 0;

    try {
      for (const { row, actual, reason } of dirtyEntries) {
        const payload = {
          stationId,
          tankId: row.tankId,
          actualQuantity: actual,
          businessDate: selectedDate,
          reason: reason || undefined,
        };
        const identity = resolveStockCountRequestIdentity(
          pendingKeysRef.current[row.tankId] ?? null,
          payload,
        );
        pendingKeysRef.current[row.tankId] = identity;

        try {
          const res = await txService.recordStockCount(payload, {
            idempotencyKey: identity.idempotencyKey,
          });
          delete pendingKeysRef.current[row.tankId];
          setDrafts((prev) => {
            if (!(row.tankId in prev)) return prev;
            const next = { ...prev };
            delete next[row.tankId];
            return next;
          });
          savedCount += 1;
          for (const w of res.warnings ?? []) {
            if (!warnings.includes(w.message)) warnings.push(w.message);
          }
        } catch (err: any) {
          if (!isAmbiguousMutationError(err)) {
            delete pendingKeysRef.current[row.tankId];
          }
          setSaveWarnings(warnings);
          setSaveError(err?.message || `Failed to save dip reading for ${row.tankName}`);
          return;
        }
      }

      setSaveWarnings(warnings);
      setSaveSuccess(
        `Saved dip ${savedCount === 1 ? 'reading' : 'readings'} for ${savedCount} ${savedCount === 1 ? 'tank' : 'tanks'}.`,
      );
    } finally {
      setSubmitting(false);
      if (savedCount > 0) {
        runTask(
          invalidateOperational(stationId),
          'Dips saved, but the stock views may be out of date.',
        );
      }
    }
  };

  const varianceFor = (row: DailyTankDipRow): number | null => {
    const actual = parseNonNegative(draftValuesFor(row).actual);
    if (actual === null) return null;
    return actual - row.expectedQuantity;
  };

  const remarkFor = (row: DailyTankDipRow): StockRemark | null => {
    const variance = varianceFor(row);
    if (variance === null) return null;
    return autoStockRemark(variance, row.soldQuantity, row.varianceTolerancePct, true);
  };

  const hasAdjustments = tanks.some((t) => t.adjustedQuantity !== 0);

  const columns: TableColumn<DailyTankDipRow>[] = [
    {
      id: 'tank',
      header: 'Tank',
      kind: 'text',
      sortable: false,
      value: (r) => r.tankName,
      cell: (r) => (
        <div className="flex flex-col">
          <span className="font-medium text-ink-strong">{r.tankName}</span>
          <span className="text-[12px] text-ink-muted">
            {r.productName}
            {r.productCode ? ` (${r.productCode})` : ''}
          </span>
        </div>
      ),
      text: (r) => `${r.tankName} (${r.productName})`,
      width: '15%',
    },
    {
      id: 'opening',
      header: 'Opening',
      kind: 'qty',
      sortable: false,
      value: (r) => r.openingQuantity,
      unit: (r) => r.productUnit,
      width: '10%',
    },
    {
      id: 'receipts',
      header: 'Receipts',
      kind: 'qty',
      sortable: false,
      value: (r) => r.receivedQuantity,
      unit: (r) => r.productUnit,
      width: '10%',
    },
    {
      id: 'sales',
      header: 'Sales',
      kind: 'qty',
      sortable: false,
      value: (r) => r.soldQuantity,
      unit: (r) => r.productUnit,
      width: '10%',
    },
    ...(hasAdjustments
      ? ([
          {
            id: 'adjusted',
            header: 'Adj.',
            kind: 'qty',
            sortable: false,
            value: (r) => r.adjustedQuantity,
            unit: (r) => r.productUnit,
            width: '9%',
          },
        ] satisfies TableColumn<DailyTankDipRow>[])
      : []),
    {
      id: 'expected',
      header: 'Expected',
      kind: 'qty',
      sortable: false,
      value: (r) => r.expectedQuantity,
      unit: (r) => r.productUnit,
      width: '10%',
    },
    {
      id: 'dip',
      header: 'Dip entry',
      kind: 'qty',
      sortable: false,
      value: (r) => parseNonNegative(draftValuesFor(r).actual),
      unit: (r) => r.productUnit,
      cell: (r) => {
        if (!editable) {
          return r.latestDip ? formatQuantity(r.latestDip.actualQuantity, r.productUnit) : '—';
        }
        return (
          <NumberInput
            aria-label={`Dip reading for ${r.tankName}`}
            min="0"
            step="any"
            value={draftValuesFor(r).actual}
            onChange={(e) => updateDraft(r, { actual: e.target.value })}
            placeholder="0"
            className="h-8 w-28 text-right font-mono"
            disabled={submitting}
          />
        );
      },
      text: (r) => {
        const val = draftValuesFor(r).actual;
        return val ? `${val} ${r.productUnit}` : '—';
      },
      width: '13%',
    },
    {
      id: 'variance',
      header: 'Variance',
      kind: 'qty',
      sortable: false,
      value: (r) => varianceFor(r),
      unit: (r) => r.productUnit,
      cell: (r) => {
        const v = varianceFor(r);
        if (v === null) return <span className="text-ink-faint">—</span>;
        const remark = remarkFor(r);
        const tone =
          remark === 'Loss'
            ? 'font-medium text-danger-fg'
            : remark === 'Excess'
              ? 'text-warning-fg'
              : '';
        return <span className={tone}>{formatStockVariance(v, r.productUnit)}</span>;
      },
      text: (r) => {
        const v = varianceFor(r);
        return v === null ? '—' : formatStockVariance(v, r.productUnit);
      },
      width: '11%',
    },
    {
      id: 'remark',
      header: 'Auto-remark',
      kind: 'text',
      sortable: false,
      value: (r) => remarkFor(r) ?? '—',
      cell: (r) => {
        const remark = remarkFor(r);
        if (!remark) return <span className="text-ink-faint">—</span>;
        return (
          <Chip tone={REMARK_TONE[remark]} size="sm">
            {remark}
          </Chip>
        );
      },
      text: (r) => remarkFor(r) ?? '—',
      width: '11%',
    },
    {
      id: 'reason',
      header: 'Reason',
      kind: 'text',
      sortable: false,
      value: (r) => draftValuesFor(r).reason || '—',
      cell: (r) => {
        if (!editable) {
          return <span className="text-ink-muted">{r.latestDip?.reason ?? '—'}</span>;
        }
        return (
          <Select
            aria-label={`Variance reason for ${r.tankName}`}
            value={draftValuesFor(r).reason}
            onChange={(e) => updateDraft(r, { reason: e.target.value })}
            disabled={submitting}
            className="h-8 text-[12px]"
          >
            <option value="">Select reason</option>
            {VARIANCE_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {reason}
              </option>
            ))}
          </Select>
        );
      },
      text: (r) => draftValuesFor(r).reason || '—',
      width: '14%',
    },
  ];

  const recordedCount = tanks.filter((t) => t.latestDip !== null).length;
  const subtitle = data
    ? `${tanks.length} ${tanks.length === 1 ? 'tank' : 'tanks'}${recordedCount > 0 ? ` · ${recordedCount} recorded` : ''}`
    : undefined;

  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        title="Daily dip entry"
        subtitle={subtitle}
        controls={{
          range: (
            <DatePickerButton
              aria-label="Business Day"
              value={selectedDate}
              max={data?.currentBusinessDate ?? currentBusinessDate}
              onChange={handleDateChange}
              align="end"
            />
          ),
        }}
      />

      {data && isClosedDay && (
        <Banner severity="info" icon={null}>
          Showing recorded dips for closed Business Day {data.businessDate}. Switch to an open
          Business Day (such as Current Business Date {data.currentBusinessDate}) to record dips.
        </Banner>
      )}

      {data && !isClosedDay && data.openShiftAtStation && (
        <Banner severity="warning" icon={null}>
          A Shift is currently open: dips record the measurement and variance, but book stock is not
          adjusted until the Shift closes.
        </Banner>
      )}

      {saveError && (
        <Banner severity="danger" icon={null} dismissible onDismiss={() => setSaveError(null)}>
          {saveError}
        </Banner>
      )}

      {saveWarnings.length > 0 && (
        <Banner severity="warning" icon={null} dismissible onDismiss={() => setSaveWarnings([])}>
          {saveWarnings.join(' ')}
        </Banner>
      )}

      {saveSuccess && (
        <Banner severity="success" icon={null} dismissible onDismiss={() => setSaveSuccess(null)}>
          {saveSuccess}
        </Banner>
      )}

      <DataSection
        title="daily dip readings"
        query={dipsQ}
        isEmpty={tanks.length === 0}
        placeholderHeight={220}
        shape="bare"
        empty={
          <EmptyState
            icon="database"
            title="No active tanks"
            description="Add a fuel tank in Station setup to record daily dip readings."
          />
        }
      >
        <InteractiveTable
          columns={columns}
          rows={tanks}
          rowKey={(r) => r.tankId}
          aria-label="Daily tank dip entry"
        />
        {editable && tanks.length > 0 && (
          <div className="mt-3 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={submitting}
              disabled={dirtyEntries.length === 0}
              leftIcon={<Icon name="clipboard-check" size="sm" />}
              onClick={handleSave}
            >
              Save dips
            </Button>
          </div>
        )}
      </DataSection>
    </section>
  );
};
