import { and, asc, desc, eq, gte, inArray, lt, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { roundDensity } from '@pump/shared';
import { schema, type DbExecutor } from '@pump/db';
import {
  DecantationMeasurementService,
  type DecantationLinkRepository,
  type DecantationLinkView,
  type LinkableFuelPurchase,
  type LinkablePurchaseRow,
  DecantationLinker,
  type DecantationPurchaseLink,
  type DecantationPurchaseRepository,
  type DecantationDayCloseWarnings,
  type EventPublisher,
  type TankSalesReader,
  type Decantation,
  DecantationChamber,
  DecantationFlag,
  DecantationListQuery,
  DecantationRepository,
  DecantationStatus,
  DecantationTankLine,
  DensityReading,
  DensityReadingRepository,
  DensityReadingListQuery,
  DensityReadingWithContext,
} from '@pump/core';
import { DrizzleStockMovementRepository } from './inventory-repositories.js';
import { DrizzleProductRepository } from './product.repo.js';

const num = (v: string | null): number | null => (v == null ? null : Number(v));
const str = (v: number | null): string | null => (v == null ? null : String(v));
const isoOrNull = (d: Date | null): string | null => (d ? d.toISOString() : null);
const dateOrNull = (s: string | null): Date | null => (s ? new Date(s) : null);

export class DrizzleDecantationRepository implements DecantationRepository {
  constructor(private readonly db: DbExecutor) {}

  private lineRow(l: DecantationTankLine, d: Decantation) {
    return {
      id: l.id,
      organizationId: d.organizationId,
      stationId: d.stationId,
      decantationId: d.id,
      tankId: l.tankId,
      productId: l.productId,
      beforeDip: String(l.beforeDip),
      beforeDipAt: dateOrNull(l.beforeDipAt),
      observedDensity: str(l.observedDensity),
      observedTempC: str(l.observedTempC),
      roDensity: str(l.roDensity),
      afterDip: str(l.afterDip),
      afterDipAt: dateOrNull(l.afterDipAt),
      salesDuring: String(l.salesDuring),
      receivedQty: str(l.receivedQty),
      measuredBy: l.measuredBy,
      measurementRefId: l.measurementRefId,
      measuredAt: dateOrNull(l.measuredAt),
      status: l.status,
    };
  }

  private chamberRow(c: DecantationChamber, d: Decantation) {
    return {
      id: c.id,
      organizationId: d.organizationId,
      stationId: d.stationId,
      decantationId: d.id,
      tankLineId: c.tankLineId,
      chamberNo: c.chamberNo,
      capacityL: str(c.capacityL),
      sealOk: c.sealOk,
      mark: c.mark,
      dipMm: str(c.dipMm),
      emptied: c.emptied,
    };
  }

  private headerRow(d: Decantation) {
    return {
      businessDayId: d.businessDayId,
      documentNumber: d.documentNumber,
      tankerNumber: d.tankerNumber,
      driverName: d.driverName,
      unloadStartedAt: dateOrNull(d.unloadStartedAt),
      unloadEndedAt: dateOrNull(d.unloadEndedAt),
      chambersChecked: d.chambersChecked,
      status: d.status,
      flags: d.flags,
      notes: d.notes,
      recordedBy: d.recordedBy,
      updatedAt: new Date(d.updatedAt),
    };
  }

  private async insertChildren(d: Decantation): Promise<void> {
    if (d.lines.length > 0)
      await this.db
        .insert(schema.decantationTankLines)
        .values(d.lines.map((l) => this.lineRow(l, d)));
    if (d.chambers.length > 0)
      await this.db
        .insert(schema.decantationChambers)
        .values(d.chambers.map((c) => this.chamberRow(c, d)));
  }

  async insert(d: Decantation): Promise<void> {
    await this.db.insert(schema.decantations).values({
      id: d.id,
      organizationId: d.organizationId,
      stationId: d.stationId,
      createdAt: new Date(d.createdAt),
      ...this.headerRow(d),
    });
    await this.insertChildren(d);
  }

  async replace(d: Decantation): Promise<void> {
    await this.db
      .update(schema.decantations)
      .set(this.headerRow(d))
      .where(
        and(
          eq(schema.decantations.id, d.id),
          eq(schema.decantations.organizationId, d.organizationId),
        ),
      );
    // Children reference each other: density readings -> lines, chambers -> lines.
    const oldLines = await this.db
      .select({ id: schema.decantationTankLines.id })
      .from(schema.decantationTankLines)
      .where(
        and(
          eq(schema.decantationTankLines.decantationId, d.id),
          eq(schema.decantationTankLines.organizationId, d.organizationId),
          eq(schema.decantationTankLines.stationId, d.stationId),
        ),
      );
    if (oldLines.length > 0) {
      await this.db.delete(schema.densityReadings).where(
        and(
          eq(schema.densityReadings.organizationId, d.organizationId),
          eq(schema.densityReadings.stationId, d.stationId),
          inArray(
            schema.densityReadings.decantationTankLineId,
            oldLines.map((l) => l.id),
          ),
        ),
      );
    }
    await this.db
      .delete(schema.decantationChambers)
      .where(
        and(
          eq(schema.decantationChambers.decantationId, d.id),
          eq(schema.decantationChambers.organizationId, d.organizationId),
          eq(schema.decantationChambers.stationId, d.stationId),
        ),
      );
    await this.db
      .delete(schema.decantationTankLines)
      .where(
        and(
          eq(schema.decantationTankLines.decantationId, d.id),
          eq(schema.decantationTankLines.organizationId, d.organizationId),
          eq(schema.decantationTankLines.stationId, d.stationId),
        ),
      );
    await this.insertChildren(d);
  }

  private async hydrate(
    headers: Array<{ d: typeof schema.decantations.$inferSelect; businessDate: string }>,
  ): Promise<Decantation[]> {
    if (headers.length === 0) return [];
    const ids = headers.map((h) => h.d.id);
    // Headers come from one org-scoped query; children are re-scoped to the same tenant.
    const orgIds = [...new Set(headers.map((h) => h.d.organizationId))];
    const lineRows = await this.db
      .select()
      .from(schema.decantationTankLines)
      .where(
        and(
          inArray(schema.decantationTankLines.decantationId, ids),
          inArray(schema.decantationTankLines.organizationId, orgIds),
        ),
      )
      .orderBy(asc(schema.decantationTankLines.createdAt), asc(schema.decantationTankLines.id));
    const chamberRows = await this.db
      .select()
      .from(schema.decantationChambers)
      .where(
        and(
          inArray(schema.decantationChambers.decantationId, ids),
          inArray(schema.decantationChambers.organizationId, orgIds),
        ),
      )
      .orderBy(asc(schema.decantationChambers.chamberNo));
    return headers.map(({ d, businessDate }) => ({
      id: d.id,
      organizationId: d.organizationId,
      stationId: d.stationId,
      businessDayId: d.businessDayId,
      businessDate,
      documentNumber: d.documentNumber,
      tankerNumber: d.tankerNumber,
      driverName: d.driverName,
      unloadStartedAt: isoOrNull(d.unloadStartedAt),
      unloadEndedAt: isoOrNull(d.unloadEndedAt),
      chambersChecked: d.chambersChecked,
      status: d.status as DecantationStatus,
      flags: (d.flags ?? []) as DecantationFlag[],
      notes: d.notes,
      recordedBy: d.recordedBy,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
      lines: lineRows
        .filter((l) => l.decantationId === d.id)
        .map((l) => ({
          id: l.id,
          decantationId: l.decantationId,
          tankId: l.tankId,
          productId: l.productId,
          beforeDip: Number(l.beforeDip),
          beforeDipAt: isoOrNull(l.beforeDipAt),
          observedDensity: num(l.observedDensity),
          observedTempC: num(l.observedTempC),
          roDensity: num(l.roDensity),
          afterDip: num(l.afterDip),
          afterDipAt: isoOrNull(l.afterDipAt),
          salesDuring: Number(l.salesDuring),
          receivedQty: num(l.receivedQty),
          measuredBy: l.measuredBy as DecantationTankLine['measuredBy'],
          measurementRefId: l.measurementRefId,
          measuredAt: isoOrNull(l.measuredAt),
          status: l.status as DecantationTankLine['status'],
        })),
      chambers: chamberRows
        .filter((c) => c.decantationId === d.id)
        .map((c) => ({
          id: c.id,
          decantationId: c.decantationId,
          tankLineId: c.tankLineId,
          chamberNo: c.chamberNo,
          capacityL: num(c.capacityL),
          sealOk: c.sealOk,
          mark: c.mark as DecantationChamber['mark'],
          dipMm: num(c.dipMm),
          emptied: c.emptied,
        })),
    }));
  }

  async findById(organizationId: string, id: string): Promise<Decantation | null> {
    const rows = await this.db
      .select({ d: schema.decantations, businessDate: schema.businessDays.businessDate })
      .from(schema.decantations)
      .innerJoin(schema.businessDays, eq(schema.businessDays.id, schema.decantations.businessDayId))
      .where(
        and(eq(schema.decantations.id, id), eq(schema.decantations.organizationId, organizationId)),
      )
      .limit(1);
    return (await this.hydrate(rows))[0] ?? null;
  }

  async findPendingForTank(
    organizationId: string,
    stationId: string,
    tankId: string,
  ): Promise<Decantation[]> {
    const ids = await this.db
      .selectDistinct({ id: schema.decantationTankLines.decantationId })
      .from(schema.decantationTankLines)
      .innerJoin(
        schema.decantations,
        eq(schema.decantations.id, schema.decantationTankLines.decantationId),
      )
      .where(
        and(
          eq(schema.decantationTankLines.organizationId, organizationId),
          eq(schema.decantationTankLines.stationId, stationId),
          eq(schema.decantationTankLines.tankId, tankId),
          eq(schema.decantationTankLines.status, 'PENDING_MEASUREMENT'),
          sql`${schema.decantations.status} NOT IN ('DRAFT', 'DISCARDED')`,
        ),
      );
    if (ids.length === 0) return [];
    const rows = await this.db
      .select({ d: schema.decantations, businessDate: schema.businessDays.businessDate })
      .from(schema.decantations)
      .innerJoin(schema.businessDays, eq(schema.businessDays.id, schema.decantations.businessDayId))
      .where(
        and(
          eq(schema.decantations.organizationId, organizationId),
          inArray(
            schema.decantations.id,
            ids.map((i) => i.id),
          ),
        ),
      )
      .orderBy(asc(schema.decantations.createdAt));
    return this.hydrate(rows);
  }

  async updateMeasurement(d: Decantation): Promise<void> {
    await this.db
      .update(schema.decantations)
      .set({ status: d.status, flags: d.flags, updatedAt: new Date(d.updatedAt) })
      .where(
        and(
          eq(schema.decantations.id, d.id),
          eq(schema.decantations.organizationId, d.organizationId),
        ),
      );
    for (const l of d.lines) {
      await this.db
        .update(schema.decantationTankLines)
        .set({
          afterDip: str(l.afterDip),
          afterDipAt: dateOrNull(l.afterDipAt),
          salesDuring: String(l.salesDuring),
          receivedQty: str(l.receivedQty),
          measuredBy: l.measuredBy,
          measurementRefId: l.measurementRefId,
          measuredAt: dateOrNull(l.measuredAt),
          status: l.status,
        })
        .where(
          and(
            eq(schema.decantationTankLines.id, l.id),
            eq(schema.decantationTankLines.organizationId, d.organizationId),
          ),
        );
    }
  }

  async list(q: DecantationListQuery): Promise<Decantation[]> {
    const conds = [
      eq(schema.decantations.organizationId, q.organizationId),
      eq(schema.decantations.stationId, q.stationId),
    ];
    if (q.from) conds.push(gte(schema.businessDays.businessDate, q.from));
    if (q.to) conds.push(lte(schema.businessDays.businessDate, q.to));
    if (q.status) conds.push(eq(schema.decantations.status, q.status));
    else conds.push(sql`${schema.decantations.status} <> 'DISCARDED'`);
    const rows = await this.db
      .select({ d: schema.decantations, businessDate: schema.businessDays.businessDate })
      .from(schema.decantations)
      .innerJoin(schema.businessDays, eq(schema.businessDays.id, schema.decantations.businessDayId))
      .where(and(...conds))
      .orderBy(desc(schema.businessDays.businessDate), desc(schema.decantations.createdAt))
      .limit(q.limit ?? 200);
    return this.hydrate(rows);
  }

  async getDayCloseWarnings({
    organizationId,
    stationId,
    businessDayId,
  }: {
    organizationId: string;
    stationId: string;
    businessDayId: string;
  }): Promise<DecantationDayCloseWarnings> {
    const closeDay = alias(schema.businessDays, 'close_day');
    const rows = await this.db
      .selectDistinct({
        documentNumber: schema.decantations.documentNumber,
        decantationId: schema.decantations.id,
        decantationBusinessDayId: schema.decantations.businessDayId,
        status: schema.decantations.status,
        flags: schema.decantations.flags,
        lineStatus: schema.decantationTankLines.status,
        productId: schema.decantationTankLines.productId,
        productName: schema.products.name,
        linkedPurchaseId: schema.decantationPurchases.purchaseId,
      })
      .from(schema.decantations)
      .innerJoin(
        schema.businessDays,
        and(
          eq(schema.businessDays.id, schema.decantations.businessDayId),
          eq(schema.businessDays.organizationId, schema.decantations.organizationId),
          eq(schema.businessDays.stationId, schema.decantations.stationId),
        ),
      )
      .innerJoin(
        closeDay,
        and(
          eq(closeDay.id, businessDayId),
          eq(closeDay.organizationId, organizationId),
          eq(closeDay.stationId, stationId),
        ),
      )
      .leftJoin(
        schema.decantationTankLines,
        and(
          eq(schema.decantationTankLines.decantationId, schema.decantations.id),
          eq(schema.decantationTankLines.organizationId, schema.decantations.organizationId),
          eq(schema.decantationTankLines.stationId, schema.decantations.stationId),
        ),
      )
      .leftJoin(
        schema.products,
        and(
          eq(schema.products.id, schema.decantationTankLines.productId),
          eq(schema.products.organizationId, schema.decantations.organizationId),
        ),
      )
      .leftJoin(
        schema.decantationPurchases,
        and(
          eq(schema.decantationPurchases.decantationId, schema.decantations.id),
          eq(schema.decantationPurchases.productId, schema.decantationTankLines.productId),
          eq(schema.decantationPurchases.organizationId, schema.decantations.organizationId),
          eq(schema.decantationPurchases.stationId, schema.decantations.stationId),
        ),
      )
      .where(
        and(
          eq(schema.decantations.organizationId, organizationId),
          eq(schema.decantations.stationId, stationId),
          lte(schema.businessDays.businessDate, closeDay.businessDate),
          sql`${schema.decantations.status} <> 'DISCARDED'`,
        ),
      );

    const pendingMeasurement = new Set<string>();
    const unlinkedByDocument = new Map<string, Set<string>>();
    const flagged = new Set<string>();
    const unloading = new Set<string>();
    for (const row of rows) {
      // A DRAFT is a tanker still unloading: warn once, and keep it out of the
      // measurement / linking / flag lists (it has none of those yet).
      if (row.status === 'DRAFT') {
        unloading.add(row.documentNumber);
        continue;
      }
      if (row.status === 'PENDING_MEASUREMENT' || row.lineStatus === 'PENDING_MEASUREMENT')
        pendingMeasurement.add(row.documentNumber);
      if (row.productId && !row.linkedPurchaseId) {
        const products = unlinkedByDocument.get(row.documentNumber) ?? new Set<string>();
        products.add(row.productName ?? row.productId);
        unlinkedByDocument.set(row.documentNumber, products);
      }
      if (
        row.decantationBusinessDayId === businessDayId &&
        Array.isArray(row.flags) &&
        row.flags.length > 0
      )
        flagged.add(row.documentNumber);
    }
    return {
      pendingMeasurement: [...pendingMeasurement].sort(),
      purchaseNotLinked: [...unlinkedByDocument]
        .map(([documentNumber, products]) => ({
          documentNumber,
          products: [...products].sort(),
        }))
        .sort((a, b) => a.documentNumber.localeCompare(b.documentNumber)),
      flagged: [...flagged].sort(),
      unloading: [...unloading].sort(),
    };
  }
}

/** Density readings of a discarded Decantation are history, not register data. */
const notDiscardedReading = (organizationId: string) =>
  sql`(${schema.densityReadings.decantationTankLineId} IS NULL OR ${schema.densityReadings.decantationTankLineId} NOT IN (
    SELECT dtl.id FROM decantation_tank_lines dtl
    JOIN decantations d ON d.id = dtl.decantation_id
    WHERE d.status = 'DISCARDED' AND d.organization_id = ${organizationId}))`;

export class DrizzleDensityReadingRepository implements DensityReadingRepository {
  constructor(private readonly db: DbExecutor) {}

  private mapRow(
    row: typeof schema.densityReadings.$inferSelect,
    extra?: {
      productName?: string;
      productCode?: string;
      tankName?: string | null;
      nozzleName?: string | null;
      recordedByName?: string | null;
    },
  ): DensityReadingWithContext {
    return {
      id: row.id,
      organizationId: row.organizationId,
      stationId: row.stationId,
      businessDate: row.businessDate,
      productId: row.productId,
      kind: row.kind as 'MORNING' | 'ADHOC' | 'DECANTATION',
      sampledFrom: (row.sampledFrom as 'NOZZLE' | 'TANK' | null) ?? null,
      tankId: row.tankId,
      nozzleId: row.nozzleId,
      entryMethod: row.entryMethod as 'HYDROMETER' | 'DIRECT_15',
      observedDensity: num(row.observedDensity),
      observedTempC: num(row.observedTempC),
      density15: Number(row.density15),
      decantationTankLineId: row.decantationTankLineId,
      flags: (row.flags as unknown[]) ?? [],
      recordedBy: row.recordedBy,
      recordedAt: row.recordedAt.toISOString(),
      createdAt: row.createdAt ? row.createdAt.toISOString() : undefined,
      productName: extra?.productName,
      productCode: extra?.productCode,
      tankName: extra?.tankName ?? null,
      nozzleName: extra?.nozzleName ?? null,
      recordedByName: extra?.recordedByName ?? null,
    };
  }

  async saveMany(readings: DensityReading[]): Promise<void> {
    if (readings.length === 0) return;
    await this.db.insert(schema.densityReadings).values(
      readings.map((r) => ({
        id: r.id,
        organizationId: r.organizationId,
        stationId: r.stationId,
        businessDate: r.businessDate,
        productId: r.productId,
        kind: r.kind,
        sampledFrom: r.sampledFrom,
        tankId: r.tankId,
        nozzleId: r.nozzleId,
        entryMethod: r.entryMethod,
        observedDensity: str(r.observedDensity),
        observedTempC: str(r.observedTempC),
        density15: String(r.density15),
        decantationTankLineId: r.decantationTankLineId,
        flags: r.flags,
        recordedBy: r.recordedBy,
        recordedAt: new Date(r.recordedAt),
      })),
    );
  }

  async findLatestForProduct(
    organizationId: string,
    stationId: string,
    productId: string,
    before?: { businessDate: string; recordedAt: string },
  ): Promise<DensityReading | null> {
    const conditions = [
      eq(schema.densityReadings.organizationId, organizationId),
      eq(schema.densityReadings.stationId, stationId),
      eq(schema.densityReadings.productId, productId),
      notDiscardedReading(organizationId),
    ];
    if (before) {
      // Register order is (business_date, recorded_at): the predecessor is the newest
      // reading at or before this position, so a back-dated entry compares to the
      // reading immediately before it. Ties on the instant count as preceding.
      const previous = or(
        lt(schema.densityReadings.businessDate, before.businessDate),
        and(
          eq(schema.densityReadings.businessDate, before.businessDate),
          lte(schema.densityReadings.recordedAt, new Date(before.recordedAt)),
        ),
      );
      if (previous) conditions.push(previous);
    }
    const [row] = await this.db
      .select()
      .from(schema.densityReadings)
      .where(and(...conditions))
      .orderBy(
        desc(schema.densityReadings.businessDate),
        desc(schema.densityReadings.recordedAt),
        desc(schema.densityReadings.createdAt),
      )
      .limit(1);

    return row ? this.mapRow(row) : null;
  }

  async hasInterveningDecantation(
    organizationId: string,
    stationId: string,
    productId: string,
    afterTimestamp: string,
    beforeTimestamp: string,
  ): Promise<boolean> {
    const after = new Date(afterTimestamp);
    const before = new Date(beforeTimestamp);

    // Check density_readings with kind = DECANTATION
    const [reading] = await this.db
      .select({ id: schema.densityReadings.id })
      .from(schema.densityReadings)
      .where(
        and(
          eq(schema.densityReadings.organizationId, organizationId),
          eq(schema.densityReadings.stationId, stationId),
          eq(schema.densityReadings.productId, productId),
          eq(schema.densityReadings.kind, 'DECANTATION'),
          notDiscardedReading(organizationId),
          gte(schema.densityReadings.recordedAt, after),
          lte(schema.densityReadings.recordedAt, before),
        ),
      )
      .limit(1);

    if (reading) return true;

    // Check decantations and decantation_tank_lines directly
    const [line] = await this.db
      .select({ id: schema.decantationTankLines.id })
      .from(schema.decantationTankLines)
      .innerJoin(
        schema.decantations,
        eq(schema.decantationTankLines.decantationId, schema.decantations.id),
      )
      .where(
        and(
          eq(schema.decantations.organizationId, organizationId),
          eq(schema.decantations.stationId, stationId),
          eq(schema.decantationTankLines.organizationId, organizationId),
          sql`${schema.decantations.status} <> 'DISCARDED'`,
          eq(schema.decantationTankLines.productId, productId),
          gte(schema.decantations.createdAt, after),
          lte(schema.decantations.createdAt, before),
        ),
      )
      .limit(1);

    return !!line;
  }

  async list(query: DensityReadingListQuery): Promise<DensityReadingWithContext[]> {
    const conditions = [
      eq(schema.densityReadings.organizationId, query.organizationId),
      eq(schema.densityReadings.stationId, query.stationId),
    ];
    if (query.productId) {
      conditions.push(eq(schema.densityReadings.productId, query.productId));
    }
    if (query.from) {
      conditions.push(gte(schema.densityReadings.businessDate, query.from));
    }
    if (query.to) {
      conditions.push(lte(schema.densityReadings.businessDate, query.to));
    }
    if (query.kind) {
      conditions.push(eq(schema.densityReadings.kind, query.kind));
    }
    conditions.push(notDiscardedReading(query.organizationId));

    const rows = await this.db
      .select({
        reading: schema.densityReadings,
        productName: schema.products.name,
        productCode: schema.products.code,
        tankName: schema.tanks.name,
        nozzleName: schema.nozzles.name,
        recordedByName: schema.users.fullName,
      })
      .from(schema.densityReadings)
      .leftJoin(
        schema.products,
        and(
          eq(schema.densityReadings.productId, schema.products.id),
          eq(schema.products.organizationId, query.organizationId),
        ),
      )
      .leftJoin(
        schema.tanks,
        and(
          eq(schema.densityReadings.tankId, schema.tanks.id),
          eq(schema.tanks.organizationId, query.organizationId),
          eq(schema.tanks.stationId, query.stationId),
        ),
      )
      .leftJoin(
        schema.nozzles,
        and(
          eq(schema.densityReadings.nozzleId, schema.nozzles.id),
          eq(schema.nozzles.organizationId, query.organizationId),
          eq(schema.nozzles.stationId, query.stationId),
        ),
      )
      .leftJoin(
        schema.users,
        and(
          eq(schema.densityReadings.recordedBy, schema.users.id),
          eq(schema.users.organizationId, query.organizationId),
        ),
      )
      .where(and(...conditions))
      .orderBy(
        desc(schema.densityReadings.businessDate),
        desc(schema.densityReadings.recordedAt),
        desc(schema.densityReadings.createdAt),
      )
      .limit(query.limit ?? 500);

    const items = rows.map((r) =>
      this.mapRow(r.reading, {
        productName: r.productName ?? undefined,
        productCode: r.productCode ?? undefined,
        tankName: r.tankName,
        nozzleName: r.nozzleName,
        recordedByName: r.recordedByName,
      }),
    );

    // Compute delta vs previous reading of that product
    const byProduct = new Map<string, DensityReadingWithContext[]>();
    for (const item of items) {
      if (!byProduct.has(item.productId)) {
        byProduct.set(item.productId, []);
      }
      byProduct.get(item.productId)!.push(item);
    }

    for (const prodItems of byProduct.values()) {
      const ascItems = [...prodItems].reverse();
      for (let i = 0; i < ascItems.length; i++) {
        if (i === 0) {
          ascItems[i].delta = null;
        } else {
          ascItems[i].delta = roundDensity(ascItems[i].density15 - ascItems[i - 1].density15, 2);
        }
      }
    }

    return items;
  }

  async listFuelProductsWithActiveTanks(
    organizationId: string,
    stationId: string,
  ): Promise<Array<{ id: string; name: string; code: string }>> {
    return this.db
      .selectDistinct({
        id: schema.products.id,
        name: schema.products.name,
        code: schema.products.code,
      })
      .from(schema.tanks)
      .innerJoin(
        schema.products,
        and(
          eq(schema.tanks.productId, schema.products.id),
          eq(schema.products.organizationId, organizationId),
        ),
      )
      .where(
        and(
          eq(schema.tanks.organizationId, organizationId),
          eq(schema.tanks.stationId, stationId),
          eq(schema.tanks.status, 'ACTIVE'),
          eq(schema.products.productType, 'FUEL'),
          eq(schema.products.isActive, true),
        ),
      )
      .orderBy(asc(schema.products.name));
  }
}

export class DrizzleDecantationPurchaseRepository implements DecantationPurchaseRepository {
  constructor(private readonly db: DbExecutor) {}

  private toLink(r: typeof schema.decantationPurchases.$inferSelect): DecantationPurchaseLink {
    return {
      id: r.id,
      organizationId: r.organizationId,
      stationId: r.stationId,
      decantationId: r.decantationId,
      purchaseId: r.purchaseId,
      productId: r.productId,
      receivedQty: num(r.receivedQty),
      invoiceQty: num(r.invoiceQty),
      varianceQty: num(r.varianceQty),
      varianceComputedAt: isoOrNull(r.varianceComputedAt),
    };
  }

  async listForPurchaseProduct(organizationId: string, purchaseId: string, productId: string) {
    const rows = await this.db
      .select()
      .from(schema.decantationPurchases)
      .where(
        and(
          eq(schema.decantationPurchases.organizationId, organizationId),
          eq(schema.decantationPurchases.purchaseId, purchaseId),
          eq(schema.decantationPurchases.productId, productId),
          sql`${schema.decantationPurchases.decantationId} NOT IN (SELECT id FROM decantations WHERE status = 'DISCARDED' AND organization_id = ${organizationId})`,
        ),
      );
    return rows.map((r) => this.toLink(r));
  }

  async listForDecantation(organizationId: string, decantationId: string) {
    const rows = await this.db
      .select()
      .from(schema.decantationPurchases)
      .where(
        and(
          eq(schema.decantationPurchases.organizationId, organizationId),
          eq(schema.decantationPurchases.decantationId, decantationId),
        ),
      );
    return rows.map((r) => this.toLink(r));
  }

  async updateVariance(l: DecantationPurchaseLink): Promise<void> {
    await this.db
      .update(schema.decantationPurchases)
      .set({
        receivedQty: str(l.receivedQty),
        invoiceQty: str(l.invoiceQty),
        varianceQty: str(l.varianceQty),
        varianceComputedAt: dateOrNull(l.varianceComputedAt),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.decantationPurchases.id, l.id),
          eq(schema.decantationPurchases.organizationId, l.organizationId),
        ),
      );
  }

  async invoiceLine(
    organizationId: string,
    stationId: string,
    purchaseId: string,
    productId: string,
  ) {
    const rows = (await this.db.execute(sql`
      SELECT COALESCE(SUM(pi.quantity), 0) AS quantity,
        COALESCE(SUM(pi.quantity * pi.unit_price), 0) AS value,
        COUNT(*)::int AS n
      FROM purchase_items pi
      JOIN purchases p ON p.id = pi.purchase_id
      WHERE p.organization_id = ${organizationId} AND p.station_id = ${stationId}
        AND pi.purchase_id = ${purchaseId} AND pi.product_id = ${productId}
    `)) as unknown as { quantity: string; value: string; n: number }[];
    const r = rows[0];
    return r && r.n > 0 ? { quantity: Number(r.quantity), value: Number(r.value) } : null;
  }
}

export class DrizzleDecantationLinkRepository implements DecantationLinkRepository {
  constructor(private readonly db: DbExecutor) {}

  async findFuelPurchase(
    organizationId: string,
    purchaseId: string,
  ): Promise<LinkableFuelPurchase | null> {
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.station_id, p.document_number, p.invoice_number, p.entry_date,
        (p.business_day_id IS NULL AND NOT EXISTS (
          SELECT 1 FROM purchase_items x
          JOIN products xp ON xp.id = x.product_id AND xp.organization_id = p.organization_id
          WHERE x.purchase_id = p.id AND xp.product_type <> 'FUEL'
        )) AS is_fuel,
        COALESCE(s.name, 'Unknown Supplier') AS supplier_name
      FROM purchases p
      LEFT JOIN suppliers s ON s.id = p.supplier_id AND s.organization_id = p.organization_id
      WHERE p.id = ${purchaseId} AND p.organization_id = ${organizationId}
    `)) as unknown as {
      id: string;
      station_id: string | null;
      document_number: string;
      invoice_number: string | null;
      entry_date: string | null;
      is_fuel: boolean;
      supplier_name: string;
    }[];
    const p = rows[0];
    if (!p || !p.station_id) return null;
    const items = await this.db
      .select({
        productId: schema.purchaseItems.productId,
        quantity: schema.purchaseItems.quantity,
        invoiceDensity: schema.purchaseItems.invoiceDensity,
      })
      .from(schema.purchaseItems)
      .innerJoin(schema.purchases, eq(schema.purchases.id, schema.purchaseItems.purchaseId))
      .where(
        and(
          eq(schema.purchaseItems.purchaseId, purchaseId),
          eq(schema.purchases.organizationId, organizationId),
          eq(schema.purchases.stationId, p.station_id),
        ),
      );
    return {
      id: p.id,
      stationId: p.station_id,
      documentNumber: p.document_number,
      invoiceNumber: p.invoice_number,
      supplierName: p.supplier_name,
      entryDate: p.entry_date,
      isFuelPurchase: p.is_fuel,
      lines: items.map((i) => ({
        productId: i.productId,
        quantity: Number(i.quantity),
        invoiceDensity: num(i.invoiceDensity),
      })),
    };
  }

  async upsert(link: {
    id: string;
    organizationId: string;
    stationId: string;
    decantationId: string;
    purchaseId: string;
    productId: string;
  }): Promise<void> {
    await this.db
      .insert(schema.decantationPurchases)
      .values(link)
      .onConflictDoUpdate({
        target: [schema.decantationPurchases.decantationId, schema.decantationPurchases.productId],
        setWhere: eq(schema.decantationPurchases.organizationId, link.organizationId),
        set: {
          purchaseId: link.purchaseId,
          receivedQty: null,
          invoiceQty: null,
          varianceQty: null,
          varianceComputedAt: null,
          updatedAt: new Date(),
        },
      });
  }

  async remove(organizationId: string, decantationId: string, productId: string): Promise<void> {
    await this.db
      .delete(schema.decantationPurchases)
      .where(
        and(
          eq(schema.decantationPurchases.organizationId, organizationId),
          eq(schema.decantationPurchases.decantationId, decantationId),
          eq(schema.decantationPurchases.productId, productId),
        ),
      );
  }

  async listViews(
    organizationId: string,
    decantationIds: string[],
  ): Promise<DecantationLinkView[]> {
    if (decantationIds.length === 0) return [];
    const rows = (await this.db.execute(sql`
      SELECT dp.decantation_id, dp.product_id, dp.purchase_id, dp.received_qty,
        dp.variance_qty, dp.variance_computed_at, p.invoice_number,
        COALESCE(s.name, 'Unknown Supplier') AS supplier_name,
        COALESCE((SELECT SUM(pi.quantity) FROM purchase_items pi
          WHERE pi.purchase_id = dp.purchase_id AND pi.product_id = dp.product_id), 0) AS invoice_qty,
        (SELECT SUM(pi.quantity * pi.invoice_density) / NULLIF(SUM(pi.quantity), 0)
          FROM purchase_items pi
          WHERE pi.purchase_id = dp.purchase_id AND pi.product_id = dp.product_id
            AND pi.invoice_density IS NOT NULL) AS invoice_density
      FROM decantation_purchases dp
      JOIN purchases p ON p.id = dp.purchase_id
        AND p.organization_id = dp.organization_id AND p.station_id = dp.station_id
      JOIN decantations dd ON dd.id = dp.decantation_id AND dd.status <> 'DISCARDED'
      LEFT JOIN suppliers s ON s.id = p.supplier_id AND s.organization_id = dp.organization_id
      WHERE dp.organization_id = ${organizationId}
        AND dp.decantation_id IN (${sql.join(
          decantationIds.map((i) => sql`${i}`),
          sql`, `,
        )})
      ORDER BY dp.created_at
    `)) as unknown as {
      decantation_id: string;
      product_id: string;
      purchase_id: string;
      received_qty: string | null;
      variance_qty: string | null;
      variance_computed_at: Date | string | null;
      invoice_number: string | null;
      supplier_name: string;
      invoice_qty: string;
      invoice_density: string | null;
    }[];
    return rows.map((r) => ({
      decantationId: r.decantation_id,
      productId: r.product_id,
      purchaseId: r.purchase_id,
      invoiceNumber: r.invoice_number,
      supplierName: r.supplier_name,
      invoiceQty: Number(r.invoice_qty),
      invoiceDensity:
        r.invoice_density == null ? null : Math.round(Number(r.invoice_density) * 100) / 100,
      receivedQty: num(r.received_qty),
      varianceQty: num(r.variance_qty),
      varianceComputedAt: r.variance_computed_at
        ? new Date(r.variance_computed_at).toISOString()
        : null,
    }));
  }

  async listLinkable(
    organizationId: string,
    stationId: string,
    productId: string,
  ): Promise<LinkablePurchaseRow[]> {
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.document_number, p.invoice_number, p.entry_date,
        COALESCE(s.name, 'Unknown Supplier') AS supplier_name,
        SUM(pi.quantity) AS invoice_qty,
        SUM(pi.quantity * pi.invoice_density) / NULLIF(SUM(pi.quantity) FILTER (WHERE pi.invoice_density IS NOT NULL), 0) AS invoice_density,
        (SELECT COUNT(*)::int FROM decantation_purchases dp
          JOIN decantations dd ON dd.id = dp.decantation_id AND dd.status <> 'DISCARDED'
          WHERE dp.purchase_id = p.id AND dp.organization_id = p.organization_id) AS linked_count
      FROM purchases p
      JOIN purchase_items pi ON pi.purchase_id = p.id AND pi.product_id = ${productId}
      LEFT JOIN suppliers s ON s.id = p.supplier_id AND s.organization_id = ${organizationId}
      WHERE p.organization_id = ${organizationId} AND p.station_id = ${stationId}
        AND p.business_day_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM purchase_items x
          JOIN products xp ON xp.id = x.product_id AND xp.organization_id = p.organization_id
          WHERE x.purchase_id = p.id AND xp.product_type <> 'FUEL')
      GROUP BY p.id, p.document_number, p.invoice_number, p.entry_date, s.name, p.organization_id
      ORDER BY p.entry_date DESC, p.created_at DESC
      LIMIT 200
    `)) as unknown as {
      id: string;
      document_number: string;
      invoice_number: string | null;
      entry_date: string | null;
      supplier_name: string;
      invoice_qty: string;
      invoice_density: string | null;
      linked_count: number;
    }[];
    return rows.map((r) => ({
      purchaseId: r.id,
      documentNumber: r.document_number,
      invoiceNumber: r.invoice_number,
      supplierName: r.supplier_name,
      entryDate: r.entry_date,
      invoiceQty: Number(r.invoice_qty),
      invoiceDensity:
        r.invoice_density == null ? null : Math.round(Number(r.invoice_density) * 100) / 100,
      linkedDecantationCount: Number(r.linked_count),
      awaitingDecantation: Number(r.linked_count) === 0,
    }));
  }
}

/** Wires linking to a transaction; settlement reuses the #468 measurement service. */
export function createDecantationLinker(
  tx: DbExecutor,
  events: EventPublisher,
  settings?: { densityToleranceKgM3: number; settlingTimeMinutes: number },
): DecantationLinker {
  return new DecantationLinker({
    links: new DrizzleDecantationLinkRepository(tx),
    decantations: new DrizzleDecantationRepository(tx),
    settler: createDecantationMeasurement(tx, events),
    ...(settings ? { settings } : {}),
  });
}

export class DrizzleTankSalesReader implements TankSalesReader {
  constructor(private readonly db: DbExecutor) {}

  async litresSoldBetween(
    organizationId: string,
    stationId: string,
    tankId: string,
    fromIso: string,
    toIso: string,
  ): Promise<number> {
    const rows = (await this.db.execute(sql`
      SELECT COALESCE(-SUM(sm.quantity), 0) AS sold
      FROM stock_movements sm
      JOIN tanks t ON t.id = sm.tank_id
      WHERE sm.tank_id = ${tankId} AND sm.movement_type = 'Sale'
        AND t.organization_id = ${organizationId} AND t.station_id = ${stationId}
        AND sm.created_at > ${fromIso}::timestamp AND sm.created_at <= ${toIso}::timestamp
    `)) as unknown as { sold: string }[];
    return Number(rows[0]?.sold ?? 0);
  }
}

/** Wires the #468 measurement service to a transaction. */
export function createDecantationMeasurement(
  tx: DbExecutor,
  events: EventPublisher,
): DecantationMeasurementService {
  return new DecantationMeasurementService({
    decantations: new DrizzleDecantationRepository(tx),
    links: new DrizzleDecantationPurchaseRepository(tx),
    movements: new DrizzleStockMovementRepository(tx),
    products: new DrizzleProductRepository(tx),
    sales: new DrizzleTankSalesReader(tx),
    events,
  });
}
