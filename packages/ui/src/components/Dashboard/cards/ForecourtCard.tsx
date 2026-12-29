import React from 'react';
import { handoverState, shiftWorkspaceAction, statusPresentation } from '@pump/shared';
import { principalFor } from '../../../access/effectivePrincipal.js';
import { Fuel, Play } from 'lucide-react';
import { Button, Dot, StatusChip, VarianceChip } from '../../../pump-ds/index.js';
import { inr, formatQty } from '../../../utils/format.js';
import { DashboardCard } from '../frame/DashboardCard.js';
import { useDashboard } from '../frame/DashboardContext.js';
import { useForecourtModel } from './forecourt/useForecourtModel.js';
import {
  liveHeadline,
  type DuRow,
  type LastClosed,
  type LiveForecourt,
} from './forecourt/derive.js';

const DuLine: React.FC<{ du: DuRow }> = ({ du }) => (
  <li
    className="flex items-center gap-3 px-3.5 py-2 text-[13px]"
    data-testid="du-row"
    data-status={du.status}
  >
    <b className="min-w-11 shrink-0 whitespace-nowrap font-bold text-ink">{du.duName}</b>
    <div className="min-w-0 flex-1">
      <div className="truncate font-semibold text-ink">{du.attendant}</div>
      <div className="truncate text-[12px] text-ink-muted">{du.fuels}</div>
    </div>
    <div className="shrink-0 whitespace-nowrap text-right">
      {du.status === 'recorded' && (
        <>
          <div className="font-mono tabular-nums">{inr(du.declared ?? 0)}</div>
          <div className="text-[12px] text-ink-muted">declared</div>
        </>
      )}
    </div>
    <div className="w-[104px] shrink-0 text-right">
      {du.status === 'recorded' ? (
        <VarianceChip size="sm" amount={du.variance ?? 0} data-testid="variance-badge" />
      ) : (
        <StatusChip size="sm" status={handoverState(du.status)} showIcon={false} />
      )}
    </div>
  </li>
);

const Live: React.FC<{ m: LiveForecourt; onOpen?: () => void }> = ({ m, onOpen }) => (
  <div className="rounded-card border border-border-soft bg-surface">
    <div className="border-b border-border-soft px-3.5 py-3">
      {onOpen && (
        <div className="mb-1 flex flex-wrap items-baseline gap-x-2">
          <Button variant="ghost" size="xs" onClick={onOpen}>
            Shift {m.label}
          </Button>
          <span className="text-[12px] text-ink-muted">{m.duCodes.join(', ')}</span>
        </div>
      )}
      <div className="flex items-center gap-2 text-[13px] font-semibold">
        <Dot
          tone={statusPresentation(m.pastEnd ? 'shift-past-end' : 'shift-live').tone}
          pulse={!m.pastEnd}
        />
        <b className="font-semibold text-ink">
          {onOpen ? liveHeadline({ ...m, dateTag: null }) : liveHeadline(m)}
        </b>
        {onOpen && m.pastEnd && <span className="text-ink-muted">{m.elapsed}</span>}
        {m.window && <span className="font-semibold text-ink-muted">{m.window}</span>}
      </div>
      <div className="mt-2.5 flex items-center justify-between text-[13px]">
        <span className="text-ink-muted">Handovers</span>
        <b className="font-mono font-medium tabular-nums text-ink">
          {m.recorded} / {m.total}
        </b>
      </div>
      <div className="mt-1.5 flex gap-[3px]" aria-hidden="true">
        {Array.from({ length: m.total }, (_, i) => (
          <i
            key={i}
            className={`h-1.5 flex-1 rounded-full ${
              i < m.recorded ? 'bg-success-fg' : m.pastEnd ? 'bg-warning-fg' : 'bg-surface-alt'
            }`}
          />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3.5 text-[12px] text-ink-muted">
        <span>
          Floats <b className="font-mono font-medium tabular-nums text-ink">{inr(m.floats)}</b>
        </span>
        {m.open > 0 && (
          <span className={`ml-auto ${m.pastEnd ? 'text-warning-fg' : ''}`}>
            {m.pastEnd
              ? `${m.open} overdue`
              : `${m.open} to hand over${m.endLabel ? ` by ${m.endLabel}` : ''}`}
          </span>
        )}
      </div>
    </div>
    <ul className="divide-y divide-border-soft">
      {m.dus.map((d) => (
        <DuLine key={d.key} du={d} />
      ))}
    </ul>
  </div>
);

const LastClosedBlock: React.FC<{ last: LastClosed; onOpen: () => void }> = ({ last, onOpen }) => (
  <div
    className="mt-2 rounded-card border border-border-soft bg-surface px-3.5 py-3"
    data-testid="last-closed"
  >
    <div className="flex items-center">
      <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-muted">
        Last closed: {last.label}
      </span>
      <button
        type="button"
        className="ml-auto text-[13px] font-medium text-brand hover:underline"
        onClick={onOpen}
      >
        Summary ›
      </button>
    </div>
    <div className="mt-1.5 flex gap-[18px] text-[13px]">
      <div>
        <div className="text-[12px] text-ink-muted">Sales</div>
        <div className="font-mono text-[13px] tabular-nums">
          {last.sales == null ? '—' : inr(last.sales)}
        </div>
      </div>
      <div>
        <div className="text-[12px] text-ink-muted">Litres</div>
        <div className="font-mono text-[13px] tabular-nums">
          {last.litres == null ? '—' : formatQty(last.litres, 0)}
        </div>
      </div>
      <div>
        <div className="text-[12px] text-ink-muted">Variance</div>
        {last.variance == null ? (
          <div>—</div>
        ) : (
          <VarianceChip size="sm" amount={last.variance} data-testid="variance-badge" />
        )}
      </div>
    </div>
  </div>
);

export const ForecourtCard: React.FC = () => {
  const { role, onNavigate } = useDashboard();
  const { model, queries } = useForecourtModel();
  const canAct = shiftWorkspaceAction(principalFor(role)) === 'act';
  const openSummary = (id: string) => onNavigate('/shifts', { openShiftSummaryId: id });

  return (
    <DashboardCard
      card="forecourt"
      title="Forecourt"
      variant="plain"
      query={queries}
      placeholderHeight={330}
    >
      {model?.kind === 'concurrent' ? (
        <div className="flex flex-col gap-2">
          {model.shifts.map((shift) => (
            <Live
              key={shift.shiftId}
              m={shift}
              onOpen={() => onNavigate('/shifts', { openLiveShiftId: shift.shiftId })}
            />
          ))}
        </div>
      ) : model?.kind === 'live' ? (
        <Live m={model} />
      ) : model ? (
        <div className="rounded-card border border-border-soft bg-surface px-4 py-5 text-center">
          <div className="mx-auto grid size-11 place-items-center rounded-card bg-surface-alt text-ink-muted">
            <Fuel className="size-[22px]" aria-hidden="true" />
          </div>
          <div className="mt-2.5 text-[13px] font-semibold text-ink">
            {model.kind === 'between'
              ? 'Between shifts'
              : model.kind === 'done'
                ? 'Day’s shifts done'
                : 'No shift running'}
          </div>
          {model.hint && <div className="mt-1 text-[12px] text-ink-muted">{model.hint}</div>}
          {model.kind === 'done' ? null : canAct ? (
            <Button
              className="mt-3"
              variant="primary"
              size="sm"
              leftIcon={<Play />}
              onClick={() => onNavigate('/shifts')}
            >
              Open shift
            </Button>
          ) : (
            <div className="mt-2.5 text-[12px] text-ink-muted">
              A manager or staff member opens the shift.
            </div>
          )}
        </div>
      ) : null}
      {model?.last && (
        <LastClosedBlock last={model.last} onOpen={() => openSummary(model.last!.shiftId)} />
      )}
    </DashboardCard>
  );
};
