import React, { useContext, useMemo, useState } from 'react';
import {
  can,
  resolveDecantationSettings,
  resolveTankLevelSettings,
  TANK_TONE_LABEL,
  type RecordDensityReadingPayload,
  type Role,
  type Station,
} from '@pump/shared';
import {
  formatDensity,
  formatQuantity,
  isoToLocalTime,
  principalFor,
  toDecantationRow,
  useDecantations,
  useDensityTodaySummary,
  useInventoryStatus,
  useKeyedSave,
  useNozzles,
  useProducts,
  useRecordDensityReading,
  useTanks,
} from '@pump/ui';
import { DECANTATIONS_ROUTE } from '../../lib/attention/routes.js';
import { businessDateLabel } from '../../lib/dates.js';
import { useDecantationNames } from '../../lib/decantation/names.js';
import { deriveTanks, type TankGauge } from '../../lib/home/figures.js';
import { ShellContext, useStationTimeZone } from '../../shell/context.js';
import { useNav } from '../../shell/nav.js';
import {
  DetailPage,
  ListGroup,
  ListRow,
  SectionLabel,
  StateCard,
  StatusBadge,
} from '../../ui/index.js';
import {
  DecantationsListPage,
  openDecantation,
  STATUS_BADGE,
} from '../decantation/DecantationsListPage.js';
import { TankerArrivedPage } from '../decantation/TankerArrivedPage.js';
import { DensityPage } from '../density/DensityPage.js';
import { formatTime } from '../density/format.js';
import { RecordDensitySheet } from '../density/RecordDensitySheet.js';
import { TANK_TEXT, TankTube, tankDisplayLabel } from '../home/tankVisual.js';

const RECENT_DECANTATIONS = 5;

export interface TankDetailPageProps {
  station: Station;
  tank: TankGauge;
  role?: Role | null;
}

/**
 * Tank Detail: full tank stock summary (capacity, %, cover), density status &
 * recording for this tank's fuel product, and recent decantations involving
 * this tank with "Tanker arrived".
 */
export const TankDetailPage: React.FC<TankDetailPageProps> = ({
  station,
  tank: initialTank,
  role: roleProp,
}) => {
  const nav = useNav();
  const shellRole = useContext(ShellContext)?.role ?? null;
  const role = roleProp ?? shellRole;
  const tz = useStationTimeZone();
  const [sheetOpen, setSheetOpen] = useState(false);

  const canDensity = !!role && can(principalFor(role), 'inventory.density');
  const canDecantation = !!role && can(principalFor(role), 'inventory.decantation');

  const settings = useMemo(() => resolveDecantationSettings(station.settings), [station.settings]);
  const tankLevels = useMemo(() => resolveTankLevelSettings(station.settings), [station.settings]);

  // Live tank stock so returning from a decantation reflects updated book stock.
  const inventoryQ = useInventoryStatus(station.id);
  const tank = useMemo(() => {
    const live = deriveTanks(inventoryQ.data, tankLevels).find((t) => t.id === initialTank.id);
    return live ?? initialTank;
  }, [inventoryQ.data, tankLevels, initialTank]);

  const todayQ = useDensityTodaySummary(station.id, undefined, { enabled: canDensity });
  const productsQ = useProducts({ enabled: canDensity });
  const tanksQ = useTanks(station.id, { enabled: canDensity });
  const nozzlesQ = useNozzles(station.id, { enabled: canDensity });
  const record = useRecordDensityReading(station.id);
  const keyedSave = useKeyedSave(`density:record:${station.id}:${tank.id}`);

  const fuelProducts = useMemo(
    () => (productsQ.data ?? []).filter((p) => p.productType === 'FUEL' && p.isActive),
    [productsQ.data],
  );
  const densityProduct = useMemo(
    () => todayQ.data?.products.find((p) => p.productId === tank.productId) ?? null,
    [todayQ.data, tank.productId],
  );
  const currentDensity = densityProduct?.latestToday ?? null;
  const latestDensity = currentDensity ?? densityProduct?.lastReadings[0] ?? null;

  const decantationsQ = useDecantations(station.id, undefined, { enabled: canDecantation });
  const names = useDecantationNames(station.id);
  const tankDecantations = useMemo(
    () =>
      (decantationsQ.data ?? [])
        .filter((d) => d.lines.some((l) => l.tankId === tank.id))
        .slice(0, RECENT_DECANTATIONS)
        .map((d) => toDecantationRow(d, names, settings.quantityTolerance)),
    [decantationsQ.data, tank.id, names, settings.quantityTolerance],
  );

  const saveDensity = async (payload: RecordDensityReadingPayload) => {
    await keyedSave(payload, (idempotencyKey) => record.mutateAsync({ payload, idempotencyKey }));
    setSheetOpen(false);
  };

  const title = tankDisplayLabel(tank);
  const productLabel = tank.productName || tank.title;

  return (
    <DetailPage title={title} subtitle={station.name}>
      <div className="flex flex-col pb-4">
        <section
          aria-label="Tank summary"
          data-level={tank.level}
          className="mx-3 mt-1 flex items-stretch gap-3 rounded-2xl border border-line bg-card p-3.5"
        >
          <TankTube level={tank.level} fill={tank.fill} heightClassName="h-[84px]" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="m-0 truncate text-sm font-bold text-text-high">{title}</h2>
              <span className="rounded-md border border-line bg-card-alt px-2 py-0.5 text-xs font-semibold text-text-muted">
                {productLabel}
                {tank.productCode && tank.productCode !== productLabel
                  ? ` · ${tank.productCode}`
                  : ''}
              </span>
            </div>
            <p className={`num mt-2 text-2xl font-medium leading-none ${TANK_TEXT[tank.level]}`}>
              {tank.pct === null ? '—' : tank.stock}
              {TANK_TONE_LABEL[tank.level] && (
                <span className="sr-only"> {TANK_TONE_LABEL[tank.level]}</span>
              )}
            </p>
            {tank.detail && <p className="num mt-1.5 text-xs text-text-muted">{tank.detail}</p>}
            {tank.cover && (
              <p className="num mt-0.5 text-xs text-text-muted">Cover · {tank.cover}</p>
            )}
            {tank.waitingOnDecantation && (
              <p className="mt-1.5 text-xs font-semibold text-warn-fg">Waiting on decantation</p>
            )}
          </div>
        </section>

        {canDensity && (
          <>
            <SectionLabel
              right={
                <button type="button" onClick={() => nav.push(<DensityPage />, 'density')}>
                  Register ›
                </button>
              }
            >
              Density
            </SectionLabel>
            <div className="mx-3 flex flex-col gap-2.5 rounded-2xl border border-line bg-card p-3.5">
              {todayQ.isLoading && !todayQ.data ? (
                <p className="m-0 text-xs text-text-muted">Loading density readings…</p>
              ) : todayQ.isError && !todayQ.data ? (
                <div className="flex items-center justify-between gap-2">
                  <p role="alert" className="m-0 text-xs text-bad-fg">
                    Could not load density readings.
                  </p>
                  <button
                    type="button"
                    onClick={() => void todayQ.refetch()}
                    className="hit-44 h-8 rounded-lg border border-line px-2.5 text-xs font-semibold text-text-high"
                  >
                    Retry
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="m-0 text-xs font-semibold text-text-high">{productLabel}</p>
                      <p className="m-0 mt-0.5 text-xs text-text-muted">
                        {currentDensity
                          ? `Today · ${formatTime(currentDensity.recordedAt)}`
                          : latestDensity
                            ? `Last reading · ${businessDateLabel(latestDensity.businessDate)}`
                            : 'No readings yet'}
                      </p>
                    </div>
                    <StatusBadge tone={currentDensity ? 'good' : 'warn'}>
                      {currentDensity ? 'Recorded today' : 'Missing today'}
                    </StatusBadge>
                  </div>
                  <p className="num m-0 text-xl font-medium leading-none text-text-high">
                    {formatDensity(latestDensity?.density15)}
                    <span className="ml-1 text-xs font-medium text-text-muted">kg/m³ at 15 °C</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setSheetOpen(true)}
                    className="hit-44 h-10 w-full rounded-xl bg-accent px-4 text-[13px] font-bold text-on-accent"
                  >
                    Record density
                  </button>
                </>
              )}
            </div>
          </>
        )}

        {canDecantation && (
          <>
            <SectionLabel
              right={
                <button
                  type="button"
                  onClick={() =>
                    nav.push(<DecantationsListPage station={station} />, DECANTATIONS_ROUTE)
                  }
                >
                  All decantations ›
                </button>
              }
            >
              Decantations
            </SectionLabel>
            <div className="px-3 pb-2">
              <button
                type="button"
                onClick={() =>
                  nav.push(
                    <TankerArrivedPage station={station} presetTankId={tank.id} />,
                    'tanker-arrived',
                  )
                }
                className="hit-44 h-10 w-full rounded-xl bg-accent-soft px-4 text-[13px] font-bold text-accent"
              >
                Tanker arrived
              </button>
            </div>
            {decantationsQ.isLoading && !decantationsQ.data ? (
              <StateCard kind="loading">Loading decantations…</StateCard>
            ) : decantationsQ.isError && !decantationsQ.data ? (
              <StateCard kind="error" onRetry={() => void decantationsQ.refetch()}>
                Could not load decantations.
              </StateCard>
            ) : tankDecantations.length === 0 ? (
              <StateCard kind="empty">No decantations recorded for this tank yet.</StateCard>
            ) : (
              <ListGroup>
                {tankDecantations.map((r) => {
                  const d = r.decantation;
                  const badge = STATUS_BADGE[d.status];
                  const meta = [
                    d.businessDate ? businessDateLabel(d.businessDate) : null,
                    isoToLocalTime(d.unloadStartedAt ?? d.createdAt, tz),
                    r.receivedQty != null ? formatQuantity(r.receivedQty, 'L') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <ListRow
                      key={d.id}
                      title={d.tankerNumber}
                      meta={meta}
                      wrapMeta
                      end={
                        <span className="flex flex-col items-end gap-1">
                          <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                          {d.flags.length > 0 && (
                            <StatusBadge tone="bad">
                              {d.flags.length} flag{d.flags.length === 1 ? '' : 's'}
                            </StatusBadge>
                          )}
                        </span>
                      }
                      onPress={() => openDecantation(nav, station, d)}
                    />
                  );
                })}
              </ListGroup>
            )}
          </>
        )}
      </div>

      {canDensity && (
        <RecordDensitySheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          stationId={station.id}
          products={fuelProducts}
          tanks={tanksQ.data ?? []}
          nozzles={nozzlesQ.data ?? []}
          presetProductId={tank.productId || fuelProducts[0]?.id || ''}
          presetTankId={tank.id}
          defaultEntryMethod={settings.densityEntryMethod}
          method={settings.densityMethod}
          tolerance={settings.densityToleranceKgM3}
          lastDensityFor={(productId) =>
            todayQ.data?.products.find((p) => p.productId === productId)?.lastReadings[0]
              ?.density15 ?? null
          }
          saving={record.isPending}
          onSave={saveDensity}
        />
      )}
    </DetailPage>
  );
};
