import {
  autoStockRemark,
  isStockVarianceWithinTolerance,
  resolveProductVarianceTolerance,
  round2,
  type TankVariationDayRow,
  type TankVariationReport,
  type TankVariationTankSummary,
} from '@pump/shared';
import type {
  TankVariationDayMovementSource,
  TankVariationReportQuery,
  TankVariationReportSource,
} from './ports.js';

export function composeTankVariationReport(
  source: TankVariationReportSource,
  query: TankVariationReportQuery,
  generatedAt: string,
): TankVariationReport {
  const sortedDays = [...source.days].sort((a, b) => a.businessDate.localeCompare(b.businessDate));
  const previewDates = sortedDays.filter((d) => d.status !== 'CLOSED').map((d) => d.businessDate);

  const movementByKey = new Map<string, TankVariationDayMovementSource>();
  for (const m of source.movements) {
    movementByKey.set(`${m.businessDate}:${m.tankId}`, m);
  }

  const tanksSorted = [...source.tanks].sort((a, b) => a.tankName.localeCompare(b.tankName));
  const days: TankVariationDayRow[] = [];
  const tankSummaries: TankVariationTankSummary[] = [];

  for (const tank of tanksSorted) {
    const tolerancePct = resolveProductVarianceTolerance(tank.varianceTolerancePct);
    const opening = round2(tank.openingBeforeRange);
    let runningBook = opening;
    let receiptsTotal = 0;
    let loadsTotal = 0;
    let salesTotal = 0;
    let adjustedTotal = 0;
    let gainL = 0;
    let lossL = 0;
    let netL = 0;
    let daysWithDip = 0;
    let daysOver = 0;
    let lastDipClosing: number | null = null;

    for (const day of sortedDays) {
      const m = movementByKey.get(`${day.businessDate}:${tank.tankId}`);
      const receipts = round2(m?.receipts ?? 0);
      const loads = m?.loads ?? 0;
      const sales = round2(m?.sales ?? 0);
      const adjusted = round2(m?.adjusted ?? 0);
      const openingBook = round2(runningBook);
      const bookClosing = round2(openingBook + receipts - sales + adjusted);
      const dipClosing =
        m?.dipClosing !== null && m?.dipClosing !== undefined ? round2(m.dipClosing) : null;

      let varianceL: number | null = null;
      let variancePct: number | null = null;
      let overLimit = false;
      let remark: TankVariationDayRow['remark'] = null;

      if (dipClosing !== null) {
        varianceL = round2(dipClosing - bookClosing);
        variancePct = sales > 0 ? round2((varianceL / sales) * 100) : varianceL === 0 ? 0 : null;
        overLimit = !isStockVarianceWithinTolerance(varianceL, sales, tolerancePct);
        remark = autoStockRemark(varianceL, sales, tolerancePct, true);

        daysWithDip += 1;
        if (overLimit) daysOver += 1;
        if (varianceL > 0) gainL = round2(gainL + varianceL);
        if (varianceL < 0) lossL = round2(lossL + varianceL);
        netL = round2(netL + varianceL);
        lastDipClosing = dipClosing;
        runningBook = dipClosing;
      } else {
        runningBook = bookClosing;
      }

      receiptsTotal = round2(receiptsTotal + receipts);
      loadsTotal += loads;
      salesTotal = round2(salesTotal + sales);
      adjustedTotal = round2(adjustedTotal + adjusted);

      days.push({
        date: day.businessDate,
        isPreview: day.status !== 'CLOSED',
        tankId: tank.tankId,
        tankName: tank.tankName,
        productId: tank.productId,
        productName: tank.productName,
        productCode: tank.productCode,
        unit: tank.unit,
        tolerancePct,
        openingBook,
        receipts,
        sales,
        adjusted,
        bookClosing,
        dipClosing,
        varianceL,
        variancePct,
        overLimit,
        remark,
        reason: m?.reason ?? null,
        note: m?.note ?? null,
      });
    }

    const periodBookClosing = round2(opening + receiptsTotal - salesTotal + adjustedTotal);
    const periodVariancePct =
      salesTotal > 0 ? round2((netL / salesTotal) * 100) : netL === 0 ? 0 : null;
    const netValue = tank.costPrice !== null ? round2(netL * tank.costPrice) : null;

    tankSummaries.push({
      tankId: tank.tankId,
      tankName: tank.tankName,
      productId: tank.productId,
      productName: tank.productName,
      productCode: tank.productCode,
      capacity: round2(tank.capacity),
      unit: tank.unit,
      tolerancePct,
      costPrice: tank.costPrice !== null ? round2(tank.costPrice) : null,
      opening,
      receipts: receiptsTotal,
      loads: loadsTotal,
      sales: salesTotal,
      adjusted: adjustedTotal,
      bookClosing: periodBookClosing,
      dipClosing: lastDipClosing,
      gainL,
      lossL,
      netL,
      netValue,
      variancePct: periodVariancePct,
      daysWithDip,
      daysOver,
    });
  }

  const abnormalRows = days
    .filter((d) => d.overLimit)
    .sort((a, b) => a.date.localeCompare(b.date) || a.tankName.localeCompare(b.tankName));

  const tolerances = new Set(tankSummaries.map((t) => t.tolerancePct));
  const uniformTolerancePct = tolerances.size === 1 ? [...tolerances][0] : null;

  const totalExcessL = round2(tankSummaries.reduce((a, t) => a + t.gainL, 0));
  const totalLossL = round2(tankSummaries.reduce((a, t) => a + t.lossL, 0));
  const netVarianceL = round2(tankSummaries.reduce((a, t) => a + t.netL, 0));
  const allHaveCost = tankSummaries.every((t) => t.netValue !== null);
  const netVarianceValue = allHaveCost
    ? round2(tankSummaries.reduce((a, t) => a + (t.netValue ?? 0), 0))
    : null;
  const totalSales = round2(tankSummaries.reduce((a, t) => a + t.sales, 0));
  const allHaveDipClosing =
    tankSummaries.length > 0 && tankSummaries.every((t) => t.dipClosing !== null);
  const totals = {
    opening: round2(tankSummaries.reduce((a, t) => a + t.opening, 0)),
    receipts: round2(tankSummaries.reduce((a, t) => a + t.receipts, 0)),
    sales: totalSales,
    bookClosing: round2(tankSummaries.reduce((a, t) => a + t.bookClosing, 0)),
    dipClosing: allHaveDipClosing
      ? round2(tankSummaries.reduce((a, t) => a + (t.dipClosing ?? 0), 0))
      : null,
    netVariancePct:
      totalSales > 0 ? round2((netVarianceL / totalSales) * 100) : netVarianceL === 0 ? 0 : null,
    abnormalNetL: round2(abnormalRows.reduce((a, d) => a + (d.varianceL ?? 0), 0)),
  };

  return {
    stationId: query.stationId,
    from: query.from,
    to: query.to,
    generatedAt,
    filters: {
      tankId: query.tankId ?? null,
      productId: query.productId ?? null,
    },
    previewDates,
    uniformTolerancePct,
    totals,
    kpis: {
      totalExcessL,
      totalLossL,
      netVarianceL,
      netVarianceValue,
      abnormalDays: abnormalRows.length,
    },
    tanks: tankSummaries,
    days,
    abnormalRows,
    availableFilters: {
      tanks: [...source.filterOptions.tanks].sort((a, b) => a.name.localeCompare(b.name)),
      fuels: [...source.filterOptions.fuels].sort((a, b) => a.name.localeCompare(b.name)),
    },
  };
}
