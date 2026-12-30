import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { schema, type DbClient, type DbExecutor } from '@pump/db';
import type { Role } from '@pump/shared';
import { fuelPricesNewestFirst } from './fuel-price-queries.js';
import type {
  InServiceDispenserReader,
  Tank,
  TankRepository,
  DispenserUnit,
  DispenserRepository,
  Nozzle,
  NozzleRepository,
  ShiftTemplate,
  ShiftTemplateRepository,
  Station,
  StationRepository,
  StationSettingsPatchRepository,
  User,
  UserWithAssignments,
  UserRepository,
  FuelPrice,
  FuelPriceRepository,
} from '@pump/core';

// ---------------- Tanks ----------------
export class DrizzleTankRepository implements TankRepository {
  constructor(private readonly db: DbClient) {}
  private toEntity(r: typeof schema.tanks.$inferSelect): Tank {
    return {
      id: r.id,
      organizationId: r.organizationId,
      stationId: r.stationId,
      name: r.name,
      productId: r.productId,
      capacity: r.capacity,
      status: r.status as Tank['status'],
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }
  async findById(id: string, organizationId: string): Promise<Tank | null> {
    const [r] = await this.db
      .select()
      .from(schema.tanks)
      .where(and(eq(schema.tanks.id, id), eq(schema.tanks.organizationId, organizationId)))
      .limit(1);
    return r ? this.toEntity(r) : null;
  }
  async findByIdForUpdate(id: string, organizationId: string): Promise<Tank | null> {
    const [r] = await this.db
      .select()
      .from(schema.tanks)
      .where(and(eq(schema.tanks.id, id), eq(schema.tanks.organizationId, organizationId)))
      .limit(1)
      .for('update');
    return r ? this.toEntity(r) : null;
  }
  async hasNozzles(id: string, organizationId: string): Promise<boolean> {
    const [r] = await this.db
      .select({ id: schema.nozzles.id })
      .from(schema.nozzles)
      .where(and(eq(schema.nozzles.tankId, id), eq(schema.nozzles.organizationId, organizationId)))
      .limit(1);
    return Boolean(r);
  }
  async save(t: Tank): Promise<void> {
    await this.db
      .insert(schema.tanks)
      .values({
        id: t.id,
        organizationId: t.organizationId,
        stationId: t.stationId,
        name: t.name,
        productId: t.productId,
        capacity: t.capacity,
        status: t.status,
        createdAt: new Date(t.createdAt),
        updatedAt: new Date(t.updatedAt),
      })
      .onConflictDoUpdate({
        target: schema.tanks.id,
        setWhere: eq(schema.tanks.organizationId, t.organizationId),
        set: {
          name: t.name,
          productId: t.productId,
          capacity: t.capacity,
          status: t.status,
          updatedAt: new Date(t.updatedAt),
        },
      });
  }
  async deactivateById(id: string, organizationId: string): Promise<boolean> {
    const rows = await this.db
      .update(schema.tanks)
      .set({ status: 'INACTIVE', updatedAt: new Date() })
      .where(and(eq(schema.tanks.id, id), eq(schema.tanks.organizationId, organizationId)))
      .returning({ id: schema.tanks.id });
    return rows.length > 0;
  }
  async listByStation(organizationId: string, stationId: string): Promise<Tank[]> {
    const rows = await this.db
      .select()
      .from(schema.tanks)
      .where(
        and(eq(schema.tanks.organizationId, organizationId), eq(schema.tanks.stationId, stationId)),
      );
    return rows.map((r) => this.toEntity(r));
  }
}

// ---------------- Dispensers ----------------
export class DrizzleDispenserRepository implements DispenserRepository, InServiceDispenserReader {
  constructor(private readonly db: DbExecutor) {}

  /**
   * Dispensers the station is actually running on. MAINTENANCE and INACTIVE
   * are excluded: for the length of a shift they do not exist — nobody is
   * accountable for them and their nozzles are not read (#258).
   */
  async listInServiceIds(organizationId: string, stationId: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: schema.dispenserUnits.id })
      .from(schema.dispenserUnits)
      .where(
        and(
          eq(schema.dispenserUnits.organizationId, organizationId),
          eq(schema.dispenserUnits.stationId, stationId),
          eq(schema.dispenserUnits.status, 'ACTIVE'),
        ),
      );
    return rows.map((r) => r.id);
  }
  private toEntity(r: typeof schema.dispenserUnits.$inferSelect): DispenserUnit {
    return {
      id: r.id,
      organizationId: r.organizationId,
      stationId: r.stationId,
      name: r.name,
      code: r.code,
      status: r.status as DispenserUnit['status'],
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }
  async findById(id: string, organizationId: string): Promise<DispenserUnit | null> {
    const [r] = await this.db
      .select()
      .from(schema.dispenserUnits)
      .where(
        and(
          eq(schema.dispenserUnits.id, id),
          eq(schema.dispenserUnits.organizationId, organizationId),
        ),
      )
      .limit(1);
    return r ? this.toEntity(r) : null;
  }
  async save(d: DispenserUnit): Promise<void> {
    await this.db
      .insert(schema.dispenserUnits)
      .values({
        id: d.id,
        organizationId: d.organizationId,
        stationId: d.stationId,
        name: d.name,
        code: d.code,
        status: d.status,
        createdAt: new Date(d.createdAt),
        updatedAt: new Date(d.updatedAt),
      })
      .onConflictDoUpdate({
        target: schema.dispenserUnits.id,
        setWhere: eq(schema.dispenserUnits.organizationId, d.organizationId),
        set: { name: d.name, code: d.code, status: d.status, updatedAt: new Date(d.updatedAt) },
      });
  }
  async deleteById(id: string, organizationId: string): Promise<boolean> {
    const rows = await this.db
      .delete(schema.dispenserUnits)
      .where(
        and(
          eq(schema.dispenserUnits.id, id),
          eq(schema.dispenserUnits.organizationId, organizationId),
        ),
      )
      .returning({ id: schema.dispenserUnits.id });
    return rows.length > 0;
  }
  async listByStation(organizationId: string, stationId: string): Promise<DispenserUnit[]> {
    const rows = await this.db
      .select()
      .from(schema.dispenserUnits)
      .where(
        and(
          eq(schema.dispenserUnits.organizationId, organizationId),
          eq(schema.dispenserUnits.stationId, stationId),
        ),
      );
    return rows.map((r) => this.toEntity(r));
  }
}

// ---------------- Nozzles ----------------
export class DrizzleNozzleRepository implements NozzleRepository {
  constructor(private readonly db: DbExecutor) {}
  private toEntity(r: typeof schema.nozzles.$inferSelect): Nozzle {
    return {
      id: r.id,
      organizationId: r.organizationId,
      stationId: r.stationId,
      duId: r.duId,
      tankId: r.tankId,
      productId: r.productId,
      name: r.name,
      currentReading: r.currentReading,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }
  async findById(id: string, organizationId: string): Promise<Nozzle | null> {
    const [r] = await this.db
      .select()
      .from(schema.nozzles)
      .where(and(eq(schema.nozzles.id, id), eq(schema.nozzles.organizationId, organizationId)))
      .limit(1);
    return r ? this.toEntity(r) : null;
  }
  async save(n: Nozzle): Promise<void> {
    await this.db
      .insert(schema.nozzles)
      .values({
        id: n.id,
        organizationId: n.organizationId,
        stationId: n.stationId,
        duId: n.duId,
        tankId: n.tankId,
        productId: n.productId,
        name: n.name,
        currentReading: n.currentReading,
        createdAt: new Date(n.createdAt),
        updatedAt: new Date(n.updatedAt),
      })
      .onConflictDoUpdate({
        target: schema.nozzles.id,
        setWhere: eq(schema.nozzles.organizationId, n.organizationId),
        set: {
          duId: n.duId,
          tankId: n.tankId,
          productId: n.productId,
          name: n.name,
          currentReading: n.currentReading,
          updatedAt: new Date(n.updatedAt),
        },
      });
  }
  async deleteById(id: string, organizationId: string): Promise<boolean> {
    const rows = await this.db
      .delete(schema.nozzles)
      .where(and(eq(schema.nozzles.id, id), eq(schema.nozzles.organizationId, organizationId)))
      .returning({ id: schema.nozzles.id });
    return rows.length > 0;
  }
  async listByStation(organizationId: string, stationId: string): Promise<Nozzle[]> {
    const rows = await this.db
      .select()
      .from(schema.nozzles)
      .where(
        and(
          eq(schema.nozzles.organizationId, organizationId),
          eq(schema.nozzles.stationId, stationId),
        ),
      );
    return rows.map((r) => this.toEntity(r));
  }
}

// ---------------- Shift Templates ----------------
export class DrizzleShiftTemplateRepository implements ShiftTemplateRepository {
  constructor(private readonly db: DbClient) {}
  private toEntity(r: typeof schema.shiftTemplates.$inferSelect): ShiftTemplate {
    return {
      id: r.id,
      organizationId: r.organizationId,
      name: r.name,
      startTime: r.startTime,
      endTime: r.endTime,
      isActive: r.isActive,
    };
  }
  async findById(id: string, organizationId: string): Promise<ShiftTemplate | null> {
    const [r] = await this.db
      .select()
      .from(schema.shiftTemplates)
      .where(
        and(
          eq(schema.shiftTemplates.id, id),
          eq(schema.shiftTemplates.organizationId, organizationId),
        ),
      )
      .limit(1);
    return r ? this.toEntity(r) : null;
  }
  async findByIdForUpdate(id: string, organizationId: string): Promise<ShiftTemplate | null> {
    const [r] = await this.db
      .select()
      .from(schema.shiftTemplates)
      .where(
        and(
          eq(schema.shiftTemplates.id, id),
          eq(schema.shiftTemplates.organizationId, organizationId),
        ),
      )
      .limit(1)
      .for('update');
    return r ? this.toEntity(r) : null;
  }
  async save(t: ShiftTemplate): Promise<void> {
    await this.db
      .insert(schema.shiftTemplates)
      .values({
        id: t.id,
        organizationId: t.organizationId,
        name: t.name,
        startTime: t.startTime,
        endTime: t.endTime,
        isActive: t.isActive,
      })
      .onConflictDoUpdate({
        target: schema.shiftTemplates.id,
        setWhere: eq(schema.shiftTemplates.organizationId, t.organizationId),
        set: { name: t.name, startTime: t.startTime, endTime: t.endTime, isActive: t.isActive },
      });
  }
  async deleteById(id: string, organizationId: string): Promise<boolean> {
    const rows = await this.db
      .delete(schema.shiftTemplates)
      .where(
        and(
          eq(schema.shiftTemplates.id, id),
          eq(schema.shiftTemplates.organizationId, organizationId),
        ),
      )
      .returning({ id: schema.shiftTemplates.id });
    return rows.length > 0;
  }
  async isReferencedByShifts(id: string, organizationId: string): Promise<boolean> {
    const [r] = await this.db
      .select({ id: schema.shifts.id })
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.shiftTemplateId, id),
          eq(schema.shifts.organizationId, organizationId),
        ),
      )
      .limit(1);
    return Boolean(r);
  }
  async listByOrganization(organizationId: string): Promise<ShiftTemplate[]> {
    const rows = await this.db
      .select()
      .from(schema.shiftTemplates)
      .where(eq(schema.shiftTemplates.organizationId, organizationId));
    return rows.map((r) => this.toEntity(r));
  }
}

// ---------------- Stations ----------------
export class DrizzleStationRepository implements StationRepository, StationSettingsPatchRepository {
  constructor(private readonly db: DbExecutor) {}
  private toEntity(r: typeof schema.stations.$inferSelect): Station {
    return {
      id: r.id,
      organizationId: r.organizationId,
      name: r.name,
      code: r.code,
      address: r.address,
      phone: r.phone,
      settings: (r.settings ?? {}) as Record<string, unknown>,
      onboardingStatus: r.onboardingStatus,
      isActive: r.isActive,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }
  async findById(id: string, organizationId: string): Promise<Station | null> {
    const [r] = await this.db
      .select()
      .from(schema.stations)
      .where(and(eq(schema.stations.id, id), eq(schema.stations.organizationId, organizationId)))
      .limit(1);
    return r ? this.toEntity(r) : null;
  }
  async save(s: Station): Promise<void> {
    await this.db
      .insert(schema.stations)
      .values({
        id: s.id,
        organizationId: s.organizationId,
        name: s.name,
        code: s.code,
        address: s.address,
        phone: s.phone,
        settings: s.settings,
        onboardingStatus: s.onboardingStatus,
        isActive: s.isActive,
        createdAt: new Date(s.createdAt),
        updatedAt: new Date(s.updatedAt),
      })
      .onConflictDoUpdate({
        target: schema.stations.id,
        setWhere: eq(schema.stations.organizationId, s.organizationId),
        set: {
          name: s.name,
          code: s.code,
          address: s.address,
          phone: s.phone,
          settings: s.settings,
          onboardingStatus: s.onboardingStatus,
          isActive: s.isActive,
          updatedAt: new Date(s.updatedAt),
        },
      });
  }
  async lockForUpdate(id: string, organizationId: string): Promise<Station | null> {
    const [r] = await this.db
      .select()
      .from(schema.stations)
      .where(and(eq(schema.stations.id, id), eq(schema.stations.organizationId, organizationId)))
      .limit(1)
      .for('update');
    return r ? this.toEntity(r) : null;
  }
  async patchSettings(
    id: string,
    organizationId: string,
    patch: Record<string, unknown>,
    updatedAt: string,
  ): Promise<Station | null> {
    const [r] = await this.db
      .update(schema.stations)
      .set({
        settings: sql`coalesce(${schema.stations.settings}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
        updatedAt: new Date(updatedAt),
      })
      .where(and(eq(schema.stations.id, id), eq(schema.stations.organizationId, organizationId)))
      .returning();
    return r ? this.toEntity(r) : null;
  }
  async listByOrganization(organizationId: string): Promise<Station[]> {
    const rows = await this.db
      .select()
      .from(schema.stations)
      .where(eq(schema.stations.organizationId, organizationId));
    return rows.map((r) => this.toEntity(r));
  }
}

// ---------------- Users ----------------
export class DrizzleUserRepository implements UserRepository {
  constructor(private readonly db: DbClient) {}
  private toEntity(r: typeof schema.users.$inferSelect): User {
    return {
      id: r.id,
      organizationId: r.organizationId,
      authUserId: r.authUserId,
      fullName: r.fullName,
      email: r.email,
      phone: r.phone,
      role: r.role as Role,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }
  async findById(id: string, organizationId: string): Promise<User | null> {
    const [r] = await this.db
      .select()
      .from(schema.users)
      .where(and(eq(schema.users.id, id), eq(schema.users.organizationId, organizationId)))
      .limit(1);
    return r ? this.toEntity(r) : null;
  }
  async save(u: User): Promise<void> {
    await this.db
      .insert(schema.users)
      .values({
        id: u.id,
        organizationId: u.organizationId,
        authUserId: u.authUserId,
        fullName: u.fullName,
        email: u.email,
        phone: u.phone,
        role: u.role,
        status: u.status,
        createdAt: new Date(u.createdAt),
        updatedAt: new Date(u.updatedAt),
      })
      .onConflictDoUpdate({
        target: schema.users.id,
        setWhere: eq(schema.users.organizationId, u.organizationId),
        set: {
          fullName: u.fullName,
          email: u.email,
          phone: u.phone,
          role: u.role,
          status: u.status,
          updatedAt: new Date(u.updatedAt),
        },
      });
  }
  async linkLogin(userId: string, authUserId: string, organizationId: string): Promise<void> {
    await this.db
      .update(schema.users)
      .set({ authUserId })
      .where(
        and(
          eq(schema.users.id, userId),
          eq(schema.users.organizationId, organizationId),
          isNull(schema.users.authUserId),
        ),
      );
  }
  async setStationAssignments(
    userId: string,
    stationIds: string[],
    organizationId: string,
  ): Promise<void> {
    if (!(await this.findById(userId, organizationId))) {
      throw new Error('User does not belong to this organization');
    }
    // Tenant integrity: every assigned station must belong to the same
    // organization — cross-tenant assignments must be structurally impossible.
    if (stationIds.length > 0) {
      const owned = await this.db
        .select({ id: schema.stations.id })
        .from(schema.stations)
        .where(
          and(
            inArray(schema.stations.id, stationIds),
            eq(schema.stations.organizationId, organizationId),
          ),
        );
      if (owned.length !== new Set(stationIds).size) {
        throw new Error('One or more stations do not belong to this organization');
      }
    }
    await this.db
      .delete(schema.userStationAssignments)
      .where(eq(schema.userStationAssignments.userId, userId));
    if (stationIds.length > 0) {
      await this.db
        .insert(schema.userStationAssignments)
        .values(stationIds.map((stationId) => ({ userId, stationId })));
    }
  }
  async listWithAssignments(organizationId: string): Promise<UserWithAssignments[]> {
    const rows = await this.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.organizationId, organizationId));
    const ids = rows.map((r) => r.id);
    const assigns =
      ids.length > 0
        ? await this.db
            .select()
            .from(schema.userStationAssignments)
            .where(inArray(schema.userStationAssignments.userId, ids))
        : [];
    const byUser = new Map<string, string[]>();
    for (const a of assigns) {
      const arr = byUser.get(a.userId) ?? [];
      arr.push(a.stationId);
      byUser.set(a.userId, arr);
    }
    return rows.map((r) => ({ ...this.toEntity(r), stationIds: byUser.get(r.id) ?? [] }));
  }
}

// ---------------- Fuel Prices ----------------
export class DrizzleFuelPriceRepository implements FuelPriceRepository {
  constructor(private readonly db: DbExecutor) {}
  private toEntity(r: typeof schema.fuelPrices.$inferSelect): FuelPrice {
    return {
      id: r.id,
      organizationId: r.organizationId,
      stationId: r.stationId,
      productId: r.productId,
      price: r.price,
      effectiveFrom: r.effectiveFrom.toISOString(),
      createdAt: r.createdAt.toISOString(),
    };
  }
  async save(p: FuelPrice): Promise<void> {
    await this.db.insert(schema.fuelPrices).values({
      id: p.id,
      organizationId: p.organizationId,
      stationId: p.stationId,
      productId: p.productId,
      price: p.price,
      effectiveFrom: new Date(p.effectiveFrom),
      createdAt: new Date(p.createdAt),
    });
  }
  /** The prices in effect at `asOf`; a scheduled price is not listed until its time (#619). */
  async listByStation(
    organizationId: string,
    stationId: string,
    asOf: string,
  ): Promise<FuelPrice[]> {
    const rows = await this.db
      .select()
      .from(schema.fuelPrices)
      .where(
        and(
          eq(schema.fuelPrices.organizationId, organizationId),
          eq(schema.fuelPrices.stationId, stationId),
          lte(schema.fuelPrices.effectiveFrom, new Date(asOf)),
        ),
      )
      .orderBy(...fuelPricesNewestFirst());
    return rows.map((r) => this.toEntity(r));
  }
}
