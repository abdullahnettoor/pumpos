import React, { useMemo, useRef, useState } from 'react';
import {
  VARIANCE_REASONS,
  autoStockRemark,
  resolveBusinessDate,
  type StockRemark,
} from '@pump/shared';
import {
  Button,
  DataSection,
  DatePickerButton,
  EmptyState,
  Icon,
  InteractiveTable,
  SectionHeader,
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

const REMARK_TONE: Record<StockRemark, string> = {
  Loss: 'bg-danger-bg text-danger-fg',
  'Evaporation Loss': 'bg-warning-bg text-warning-fg',
  Excess: 'bg-warning-bg text-warning-fg',
  OK: 'bg-success-bg text-success-fg',
};

function parseNonNegative(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Daily dip entry grid (B3, #729): every active tank for one business day with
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

  const [todayBusinessDate] = useState(() =>
    resolveBusinessDate({
      now: new Date(),
      timeZone: clock.timeZone,
      dayStartsAt: clock.dayStartsAt,
    }),
  );

  const [selectedDate, setSelectedDate] = useState(todayBusinessDate);
  const dipsQ = useDailyTankDips(stationId, selectedDate);
  const data = dipsQ.data;
  const tanks = useMemo(() => data?.tanks ?? [], [data?.tanks]);
  const isToday = data?.isToday ?? selectedDate === todayBusinessDate;
  const editable = isToday && canRecord;

  const [drafts, setDrafts] = useState<Record<string, TankDraft>>({});
  const [submitting, setSubmitting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [saveWarnings, setSaveWarnings] = useState<string[]>([]);
  const pendingKeysRef = useRef<Record<string, StockCountRequestIdentity>>({});

  const handleDateChange = (nextDate: string) => {
    setSelectedDate(nextDate);
    setDrafts({});
    setSaveError(null);
    setSaveSuccess(null);
    setSaveWarnings([]);
  };

  const getActualText = (row: DailyTankDipRow): string => {
    const draft = drafts[row.tankId];
    if (draft) return draft.actual;
    if (row.latestDip) return String(row.latestDip.actualQuantity);
    return '';
  };

  const getReasonText = (row: DailyTankDipRow): string => {
    const draft = drafts[row.tankId];
    if (draft) return draft.reason;
    return row.latestDip?.reason ?? '';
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
          reason: reason || undefined,
        };
        const identity = resolveStockCountRequestIdentity(
          pendingKeysRef.current[row.tankId] ?? null,
          payload,
        );
        pendingKeysRef.current[row.tankId] = identity;

        const res = await txService.recordStockCount(payload, {
          idempotencyKey: identity.idempotencyKey,
        });
        delete pendingKeysRef.current[row.tankId];
        savedCount += 1;
        for (const w of res.warnings ?? []) {
          if (!warnings.includes(w.message)) warnings.push(w.message);
        }
      }

      setDrafts({});
      setSaveWarnings(warnings);
      setSaveSuccess(
        `Saved dip ${savedCount === 1 ? 'reading' : 'readings'} for ${savedCount} ${savedCount === 1 ? 'tank' : 'tanks'}.`,
      );
      runTask(
        invalidateOperational(stationId),
        'Dips saved, but the stock views may be out of date.',
      );
    } catch (err: any) {
      if (!isAmbiguousMutationError(err)) {
        pendingKeysRef.current = {};
      }
      setSaveError(err?.message || 'Failed to save dip readings');
    } finally {
      setSubmitting(false);
    }
  };

  const varianceFor = (row: DailyTankDipRow): number | null => {
    if (!isToday) {
      return row.latestDip ? row.latestDip.varianceQuantity : null;
    }
    const draft = drafts[row.tankId];
    if (!draft?.dirty && row.latestDip) {
      return row.latestDip.varianceQuantity;
    }
    const actual = parseNonNegative(getActualText(row));
    if (actual === null) return null;
    return actual - row.expectedQuantity;
  };

  const remarkFor = (row: DailyTankDipRow): StockRemark | null => {
    const variance = varianceFor(row);
    if (variance === null) return null;
    return autoStockRemark(variance, row.soldQuantity, row.varianceTolerancePct, true);
  };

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
      value: (r) => {
        const n = parseNonNegative(getActualText(r));
        return n ?? r.latestDip?.actualQuantity ?? null;
      },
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
            value={getActualText(r)}
            onChange={(e) => updateDraft(r, { actual: e.target.value })}
            placeholder="0"
            className="h-8 w-28 text-right font-mono"
            disabled={submitting}
          />
        );
      },
      text: (r) => {
        const val = getActualText(r);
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
          <span
            className={`inline-flex items-center rounded-chip px-2 py-0.5 text-[12px] font-medium ${REMARK_TONE[remark]}`}
          >
            {remark}
          </span>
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
      value: (r) => getReasonText(r) || '—',
      cell: (r) => {
        if (!editable) {
          return <span className="text-ink-muted">{r.latestDip?.reason ?? '—'}</span>;
        }
        return (
          <Select
            aria-label={`Variance reason for ${r.tankName}`}
            value={getReasonText(r)}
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
      text: (r) => getReasonText(r) || '—',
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
              aria-label="Business day"
              value={selectedDate}
              max={data?.currentBusinessDate ?? todayBusinessDate}
              onChange={handleDateChange}
              align="end"
            />
          ),
        }}
      />

      {data && !data.isToday && (
        <Banner severity="info" icon={null}>
          Showing recorded dips for {data.businessDate}. Switch to today&apos;s business day (
          {data.currentBusinessDate}) to record new dips.
        </Banner>
      )}

      {data && data.isToday && data.openShiftAtStation && (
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
