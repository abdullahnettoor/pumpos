import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  boolean,
  integer,
  numeric,
  jsonb,
  primaryKey,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';
import { desc, sql } from 'drizzle-orm';

// ----------------------------------------------------
// CORE DOMAIN
// ----------------------------------------------------

export const organizations = pgTable('organizations', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: varchar('name', { length: 255 }).notNull(),
  // Typed access fields (Phase E1). Plan keys and Subscription Statuses are
  // defined in `@pump/core` (organization-access registry); the column is a
  // plain varchar so a deploy can add a plan without a schema migration.
  subscriptionPlan: varchar('subscription_plan', { length: 50 }).default('CORE').notNull(),
  subscriptionStatus: varchar('subscription_status', { length: 50 }).default('ACTIVE').notNull(),
  isDemo: boolean('is_demo').default(false).notNull(),
  demoExpiresAt: timestamp('demo_expires_at', { withTimezone: true }),
  /** Instant access is paid through. Null means no dated grace. */
  accessUntil: timestamp('access_until', { withTimezone: true }),
  /**
   * When PumpOS manually stopped this Organization for a security, legal,
   * fraud or abuse reason. Deliberately NOT a Subscription Status: suspension
   * is independent of billing, so paying an invoice must never clear it.
   */
  suspendedAt: timestamp('suspended_at', { withTimezone: true }),
  metadata: jsonb('metadata').default({}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const stations = pgTable('stations', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .references(() => organizations.id)
    .notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  code: varchar('code', { length: 50 }).notNull(),
  address: varchar('address', { length: 500 }),
  phone: varchar('phone', { length: 50 }),
  settings: jsonb('settings')
    .default({
      shift_grace_minutes: 15,
      shift_lock_grace_days: 3,
      offline_warning_days: 3,
      offline_critical_days: 7,
    })
    .notNull(),
  onboardingStatus: varchar('onboarding_status', { length: 50 }).default('NOT_STARTED').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    authUserId: uuid('auth_user_id'), // Supabase auth link
    fullName: varchar('full_name', { length: 255 }).notNull(),
    email: varchar('email', { length: 255 }),
    phone: varchar('phone', { length: 50 }),
    role: varchar('role', { length: 50 }).default('Staff').notNull(), // 'Owner', 'Manager', 'Accountant', 'Staff'
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(), // 'ACTIVE', 'INACTIVE'
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    // One Supabase auth user maps to at most one profile row (nullable for
    // record-only users, so the uniqueness is partial).
    authUserIdUniq: uniqueIndex('users_auth_user_id_uniq')
      .on(table.authUserId)
      .where(sql`${table.authUserId} IS NOT NULL`),
  }),
);

export const userStationAssignments = pgTable('user_station_assignments', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .references(() => users.id)
    .notNull(),
  stationId: uuid('station_id')
    .references(() => stations.id)
    .notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/**
 * Per-user Permission changes (ADR 0013): the DIFFERENCE from the user's Role
 * defaults, never a full copy, so a Permission added to the catalogue later
 * follows Role defaults for everyone who has not changed it. One row per
 * user; absent row = no changes. Unknown ids are ignored at resolution time.
 */
export const userPermissionChanges = pgTable(
  'user_permission_changes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull(),
    /** Permission ids added on top of the Role defaults (string[]). */
    granted: jsonb('granted')
      .$type<string[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    /** Permission ids removed from the Role defaults (string[]). */
    revoked: jsonb('revoked')
      .$type<string[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => ({
    userUniq: uniqueIndex('user_permission_changes_user_uniq').on(t.userId),
    orgIdx: index('user_permission_changes_org_idx').on(t.organizationId),
  }),
);

// ----------------------------------------------------
// INFRASTRUCTURE DOMAIN
// ----------------------------------------------------

export const tanks = pgTable('tanks', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .references(() => organizations.id)
    .notNull(),
  stationId: uuid('station_id')
    .references(() => stations.id)
    .notNull(),
  name: varchar('name', { length: 100 }).notNull(),
  productId: uuid('product_id').notNull(), // references products table defined below
  capacity: numeric('capacity', { precision: 12, scale: 2 }).notNull(), // Liters
  status: varchar('status', { length: 20 }).default('ACTIVE').notNull(), // 'ACTIVE' | 'INACTIVE'
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const dispenserUnits = pgTable('dispenser_units', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .references(() => organizations.id)
    .notNull(),
  stationId: uuid('station_id')
    .references(() => stations.id)
    .notNull(),
  name: varchar('name', { length: 100 }).notNull(),
  code: varchar('code', { length: 50 }).notNull(),
  status: varchar('status', { length: 50 }).default('ACTIVE').notNull(), // 'ACTIVE', 'MAINTENANCE', 'INACTIVE'
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const nozzles = pgTable('nozzles', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .references(() => organizations.id)
    .notNull(),
  stationId: uuid('station_id')
    .references(() => stations.id)
    .notNull(),
  duId: uuid('du_id')
    .references(() => dispenserUnits.id)
    .notNull(),
  tankId: uuid('tank_id')
    .references(() => tanks.id)
    .notNull(),
  productId: uuid('product_id').notNull(), // references products table defined below
  name: varchar('name', { length: 100 }).notNull(),
  currentReading: numeric('current_reading', { precision: 15, scale: 3 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Payment terminal (card/UPI) machines. Captured at onboarding and linked to
// dispenser units at shift open so card/UPI takings reconcile per terminal.
export const paymentTerminals = pgTable('payment_terminals', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .references(() => organizations.id)
    .notNull(),
  stationId: uuid('station_id')
    .references(() => stations.id)
    .notNull(),
  label: varchar('label', { length: 100 }).notNull(),
  provider: varchar('provider', { length: 100 }), // bank / aggregator
  terminalCode: varchar('terminal_code', { length: 100 }), // device TID
  supportsCard: boolean('supports_card').default(true).notNull(),
  supportsUpi: boolean('supports_upi').default(true).notNull(),
  // The MERCHANT_CLEARING account this terminal settles into (Phase F). Many
  // terminals of the same acquirer (e.g. 4 Paytm machines) share one account.
  clearingAccountId: uuid('clearing_account_id'),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ----------------------------------------------------
// PRODUCT DOMAIN
// ----------------------------------------------------

export const products = pgTable('products', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .references(() => organizations.id)
    .notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  code: varchar('code', { length: 100 }).notNull(),
  productType: varchar('product_type', { length: 50 }).notNull(), // 'FUEL', 'LUBRICANT', 'ACCESSORY', 'SERVICE'
  // Which inventory engine governs this product: 'BULK' (fuel tanks), 'ITEM'
  // (packaged merchandise), or 'NONE' (services / non-stocked).
  inventoryType: varchar('inventory_type', { length: 20 }).default('ITEM').notNull(),
  stockTracked: boolean('stock_tracked').default(true).notNull(),
  isTaxable: boolean('is_taxable').default(true).notNull(),
  // Tax treatment: 'FUEL_VAT' | 'GST' | 'EXEMPT' | 'NON_TAXABLE'. Fuel is VAT
  // (outside GST); lubricants/merchandise are GST. is_taxable kept (derived).
  taxCategory: varchar('tax_category', { length: 20 }).default('GST').notNull(),
  unit: varchar('unit', { length: 50 }).notNull(),
  // Optional merchandise refinements: manufacturer/brand, finer category label,
  // and a selling price (MRP) used to prefill merchandise sales.
  brand: varchar('brand', { length: 150 }),
  // Free text per organization (canonical spelling reused); 'Fuel' is reserved
  // for tank fuels, which report as Fuel from product_type (#727).
  category: varchar('category', { length: 100 }),
  sellingPrice: numeric('selling_price', { precision: 12, scale: 2 }),
  // Stock at or below this shows as Below reorder in the stock report (#727).
  reorderLevel: numeric('reorder_level', { precision: 14, scale: 3 }),
  // Per-product stock variance tolerance as a % of sales (default 0.50%, #728).
  varianceTolerancePct: numeric('variance_tolerance_pct', { precision: 5, scale: 2 })
    .default('0.50')
    .notNull(),
  // Rolling weighted-average landed cost per unit (pre-tax for GST items where
  // input tax is creditable; tax-inclusive for fuel/VAT). Recomputed on each
  // purchase; seeded from opening cost at onboarding. Drives COGS / margin.
  costBasis: numeric('cost_basis', { precision: 14, scale: 4 }).default('0'),
  taxConfig: jsonb('tax_config').default({ gst_rate: 18, hsn_code: '' }).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ----------------------------------------------------
// STATION OPERATIONS DOMAIN (Business Day + Shift)
// ----------------------------------------------------

// The accounting / reporting period anchor. Financial events attach to a
// business day; operational (drawer) events additionally attach to a shift.
export const businessDays = pgTable(
  'business_days',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    businessDate: varchar('business_date', { length: 10 }).notNull(), // YYYY-MM-DD
    status: varchar('status', { length: 20 }).default('OPEN').notNull(), // 'OPEN' | 'CLOSED'
    openedBy: uuid('opened_by')
      .references(() => users.id)
      .notNull(),
    openedAt: timestamp('opened_at').defaultNow().notNull(),
    closedBy: uuid('closed_by').references(() => users.id),
    closedAt: timestamp('closed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => ({
    orgStationDateUniq: uniqueIndex('business_days_org_station_date_uniq').on(
      t.organizationId,
      t.stationId,
      t.businessDate,
    ),
    orgBusinessDateIdx: index('business_days_org_business_date_idx').on(
      t.organizationId,
      t.businessDate,
      t.id,
    ),
  }),
);

export const shiftTemplates = pgTable('shift_templates', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .references(() => organizations.id)
    .notNull(),
  name: varchar('name', { length: 100 }).notNull(),
  startTime: varchar('start_time', { length: 10 }).notNull(), // HH:MM
  endTime: varchar('end_time', { length: 10 }).notNull(), // HH:MM
  isActive: boolean('is_active').default(true).notNull(),
});

export const shifts = pgTable(
  'shifts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    businessDayId: uuid('business_day_id')
      .references(() => businessDays.id)
      .notNull(),
    shiftTemplateId: uuid('shift_template_id')
      .references(() => shiftTemplates.id)
      .notNull(),
    status: varchar('status', { length: 20 }).default('OPEN').notNull(), // 'OPEN' | 'CLOSED' | 'LOCKED' | 'CANCELLED'
    openedBy: uuid('opened_by')
      .references(() => users.id)
      .notNull(),
    openedAt: timestamp('opened_at').defaultNow().notNull(),
    closedBy: uuid('closed_by').references(() => users.id),
    closedAt: timestamp('closed_at'),
    lockedAt: timestamp('locked_at'),
    cancelledAt: timestamp('cancelled_at'),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelReason: text('cancel_reason'),
    // ADR 0005: drawer accountability moved to per-attendant opening floats
    // (shift_staff_assignments.opening_float); the shift-level opening cash is gone.
    closingCash: numeric('closing_cash', { precision: 12, scale: 2 }),
    denominationCount: jsonb('denomination_count').$type<Record<string, number>>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => ({
    // A Business Day's Shifts (Insights shift performance, day rollups).
    businessDayIdx: index('shifts_business_day_idx').on(t.businessDayId),
  }),
);

export const openShiftLocks = pgTable(
  'open_shift_locks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    shiftId: uuid('shift_id')
      .references(() => shifts.id, { onDelete: 'cascade' })
      .notNull(),
    resourceType: varchar('resource_type', { length: 16 }).notNull(), // 'DU' | 'ATTENDANT' | 'TERMINAL'
    resourceId: uuid('resource_id').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    resourceUniq: uniqueIndex('open_shift_locks_resource_uniq').on(
      t.organizationId,
      t.stationId,
      t.resourceType,
      t.resourceId,
    ),
    shiftIdx: index('open_shift_locks_shift_idx').on(t.shiftId),
  }),
);

export const shiftStaffAssignments = pgTable('shift_staff_assignments', {
  id: uuid('id').defaultRandom().primaryKey(),
  shiftId: uuid('shift_id')
    .references(() => shifts.id)
    .notNull(),
  userId: uuid('user_id')
    .references(() => users.id)
    .notNull(),
  duId: uuid('du_id')
    .references(() => dispenserUnits.id)
    .notNull(),
  // ADR 0005 (#278): per-attendant drawer float issued at shift open.
  openingFloat: numeric('opening_float', { precision: 12, scale: 2 }).default('0').notNull(),
  assignedAt: timestamp('assigned_at').defaultNow().notNull(),
});

// Links payment terminals to a shift (optionally to a specific DU) at open.
export const shiftTerminalLinks = pgTable('shift_terminal_links', {
  id: uuid('id').defaultRandom().primaryKey(),
  shiftId: uuid('shift_id')
    .references(() => shifts.id)
    .notNull(),
  terminalId: uuid('terminal_id')
    .references(() => paymentTerminals.id)
    .notNull(),
  duId: uuid('du_id').references(() => dispenserUnits.id),
  assignedAt: timestamp('assigned_at').defaultNow().notNull(),
});

// Phase 2 (#901): Shift Planning (Roster) — decoupled from operational execution.
export const shiftPlans = pgTable(
  'shift_plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    businessDate: varchar('business_date', { length: 10 }).notNull(), // YYYY-MM-DD
    shiftTemplateId: uuid('shift_template_id')
      .references(() => shiftTemplates.id)
      .notNull(),
    status: varchar('status', { length: 20 }).default('PLANNED').notNull(), // 'PLANNED' | 'OPENED' | 'SKIPPED'
    openedShiftId: uuid('opened_shift_id').references(() => shifts.id, {
      onDelete: 'set null',
    }),
    notes: text('notes'),
    createdBy: uuid('created_by')
      .references(() => users.id)
      .notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    archivedAt: timestamp('archived_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => ({
    slotUniq: uniqueIndex('shift_plans_station_date_template_uniq')
      .on(t.organizationId, t.stationId, t.businessDate, t.shiftTemplateId)
      .where(sql`${t.archivedAt} IS NULL`),
    stationDateIdx: index('shift_plans_station_date_idx').on(
      t.organizationId,
      t.stationId,
      t.businessDate,
    ),
    openedShiftIdx: index('shift_plans_opened_shift_idx').on(t.openedShiftId),
  }),
);

export const shiftPlanAssignments = pgTable(
  'shift_plan_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    planId: uuid('plan_id')
      .references(() => shiftPlans.id, { onDelete: 'cascade' })
      .notNull(),
    duId: uuid('du_id')
      .references(() => dispenserUnits.id)
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    planDuUniq: uniqueIndex('shift_plan_assignments_plan_du_uniq').on(t.planId, t.duId),
    userIdx: index('shift_plan_assignments_user_idx').on(t.organizationId, t.userId),
  }),
);

export const shiftPlanTerminalLinks = pgTable(
  'shift_plan_terminal_links',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    planId: uuid('plan_id')
      .references(() => shiftPlans.id, { onDelete: 'cascade' })
      .notNull(),
    terminalId: uuid('terminal_id')
      .references(() => paymentTerminals.id)
      .notNull(),
    duId: uuid('du_id').references(() => dispenserUnits.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    planTerminalUniq: uniqueIndex('shift_plan_terminal_links_plan_terminal_uniq').on(
      t.planId,
      t.terminalId,
    ),
    planIdx: index('shift_plan_terminal_links_plan_idx').on(t.planId),
  }),
);

export const nozzleReadings = pgTable('nozzle_readings', {
  id: uuid('id').defaultRandom().primaryKey(),
  shiftId: uuid('shift_id')
    .references(() => shifts.id)
    .notNull(),
  nozzleId: uuid('nozzle_id')
    .references(() => nozzles.id)
    .notNull(),
  openingReading: numeric('opening_reading', { precision: 15, scale: 3 }).notNull(),
  closingReading: numeric('closing_reading', { precision: 15, scale: 3 }).notNull(),
  volumeSold: numeric('volume_sold', { precision: 12, scale: 3 }).notNull(),
  testingVolume: numeric('testing_volume', { precision: 12, scale: 3 }).default('0').notNull(),
  unitPrice: numeric('unit_price', { precision: 10, scale: 2 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ----------------------------------------------------
// CRM & SUPPLIER DOMAINS
// ----------------------------------------------------

export const customers = pgTable('customers', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .references(() => organizations.id)
    .notNull(),
  stationId: uuid('station_id').references(() => stations.id),
  customerType: varchar('customer_type', { length: 50 }).notNull(), // 'Regular', 'Credit', 'Fleet'
  name: varchar('name', { length: 255 }).notNull(),
  phone: varchar('phone', { length: 50 }),
  creditLimit: numeric('credit_limit', { precision: 12, scale: 2 }),
  creditDays: integer('credit_days'),
  fleetCode: varchar('fleet_code', { length: 100 }),
  isPrepaid: boolean('is_prepaid').default(false).notNull(),
  prepaidBalance: numeric('prepaid_balance', { precision: 14, scale: 2 }).default('0').notNull(),
  // How the customer's receivable is settled: 'OPEN' = running account collected
  // over time; 'EOD' = expected to be cleared by end of the business day (common
  // for regular walk-in-on-account customers). Informational for reminders/reports.
  settlementCycle: varchar('settlement_cycle', { length: 20 }).default('OPEN').notNull(),
  metadata: jsonb('metadata'),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const customerVehicles = pgTable('customer_vehicles', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .references(() => organizations.id)
    .notNull(),
  customerId: uuid('customer_id')
    .references(() => customers.id)
    .notNull(),
  registrationNumber: varchar('registration_number', { length: 50 }).notNull(),
  vehicleType: varchar('vehicle_type', { length: 50 }).notNull(), // 'Car', 'Truck', 'Bus', 'Two-wheeler', etc.
  defaultProductId: uuid('default_product_id').references(() => products.id),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const customerDiscountRules = pgTable('customer_discount_rules', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .references(() => organizations.id)
    .notNull(),
  customerId: uuid('customer_id')
    .references(() => customers.id)
    .notNull(),
  productId: uuid('product_id').references(() => products.id),
  ruleType: varchar('rule_type', { length: 50 }).notNull(), // 'FLAT_PER_LITRE', 'PERCENT', 'TIERED_THRESHOLD'
  value: numeric('value', { precision: 10, scale: 4 }).notNull(),
  thresholdLitres: numeric('threshold_litres', { precision: 12, scale: 2 }),
  validFrom: timestamp('valid_from').notNull(),
  validUntil: timestamp('valid_until'),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const customerTransactions = pgTable(
  'customer_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // Nullable: customer-ledger entries (credit sales, collections) are anchored
    // to the business day; a shift link exists only for drawer-affecting cash.
    shiftId: uuid('shift_id').references(() => shifts.id),
    businessDayId: uuid('business_day_id')
      .references(() => businessDays.id)
      .notNull(),
    // Nullable: an OMC fleet-card sale ('OMC Sale') may be anonymous (paid via the
    // Oil Company's card, settled to the CMS account — not a station receivable),
    // so it can be recorded without a customer. Credit sales always carry one.
    customerId: uuid('customer_id').references(() => customers.id),
    vehicleId: uuid('vehicle_id').references(() => customerVehicles.id),
    productId: uuid('product_id').references(() => products.id),
    // Operator who recorded the credit sale (attendant accountability). Set when
    // entered within a shift; null for back-office/business-day credit entries.
    attendantId: uuid('attendant_id').references(() => users.id),
    // Dispensing unit the fuel-on-credit was dispensed from. Set when the credit
    // sale is declared within a DU handover, so each handover derives its own
    // credit-chit total. Null for merchandise credit / back-office entries.
    duId: uuid('du_id').references(() => dispenserUnits.id),
    transactionType: varchar('transaction_type', { length: 50 }).notNull(), // 'Credit Sale', 'Collection', 'Adjustment'
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    quantity: numeric('quantity', { precision: 12, scale: 3 }),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }),
    referenceType: varchar('reference_type', { length: 50 }),
    referenceId: uuid('reference_id'),
    notes: varchar('notes', { length: 500 }),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    shiftAttendantIdx: index('customer_txn_shift_attendant_idx').on(t.shiftId, t.attendantId),
    shiftDuIdx: index('customer_txn_shift_du_idx').on(t.shiftId, t.duId),
    customerBusinessDayCreatedIdx: index('customer_txn_customer_business_day_created_idx').on(
      t.customerId,
      t.businessDayId,
      t.createdAt,
    ),
  }),
);

export const suppliers = pgTable('suppliers', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .references(() => organizations.id)
    .notNull(),
  stationId: uuid('station_id').references(() => stations.id),
  name: varchar('name', { length: 255 }).notNull(),
  phone: varchar('phone', { length: 50 }),
  creditDays: integer('credit_days'),
  metadata: jsonb('metadata'),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const supplierTransactions = pgTable(
  'supplier_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentNumber: varchar('document_number', { length: 100 }).default('').notNull(),
    // ADR 0005: office record. Tenancy used to flow via business_day_id, which
    // is dropped; org/station are now explicit for RLS and date-scoped queries.
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    // Station-timezone calendar date (YYYY-MM-DD, same format as business_date).
    entryDate: varchar('entry_date', { length: 10 }).notNull(),
    supplierId: uuid('supplier_id')
      .references(() => suppliers.id)
      .notNull(),
    transactionType: varchar('transaction_type', { length: 50 }).notNull(), // 'Purchase', 'Payment', 'Adjustment'
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    // The money account a Payment moved through; replaces the paid_from enum.
    // Null for payables (Purchase, Opening Balance), which move no money.
    fundingAccountId: uuid('funding_account_id').references(() => financialAccounts.id),
    // Payment terminal used, when paid via card/UPI at a terminal (#276).
    terminalId: uuid('terminal_id').references(() => paymentTerminals.id),
    affectsDrawer: boolean('affects_drawer').default(false).notNull(),
    referenceType: varchar('reference_type', { length: 50 }),
    referenceId: uuid('reference_id'),
    notes: varchar('notes', { length: 500 }),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    orgStationEntryDateIdx: index('supplier_transactions_org_station_entry_date_idx').on(
      t.organizationId,
      t.stationId,
      t.entryDate,
    ),
    orgSupplierEntryDateIdx: index('supplier_transactions_org_supplier_entry_date_idx').on(
      t.organizationId,
      t.supplierId,
      t.entryDate,
    ),
    // The payment-has-funding CHECK lives in 0001_rls_and_triggers.sql (custom
    // SQL): drizzle-kit's regenerate-compare mishandles inline CREATE TABLE
    // checks when folded into the baseline.
  }),
);

// ----------------------------------------------------
// FINANCIAL ACCOUNTS & MONEY LEDGER (Phase F, Layer A)
// ----------------------------------------------------

// A money store: where cash actually is (drawer, petty cash, bank, card/UPI
// clearing, owner). station_id NULL = organization-shared (future multi-station).
export const financialAccounts = pgTable(
  'financial_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id').references(() => stations.id),
    // 'CASH_IN_HAND' | 'PETTY_CASH' | 'BANK' | 'MERCHANT_CLEARING' | 'OWNER'
    accountType: varchar('account_type', { length: 20 }).notNull(),
    name: varchar('name', { length: 150 }).notNull(),
    openingBalance: numeric('opening_balance', { precision: 14, scale: 2 }).default('0').notNull(),
    openingDate: varchar('opening_date', { length: 10 }), // YYYY-MM-DD
    // BANK: {bankName, accountNoMasked, ifsc}; MERCHANT_CLEARING: {terminalId, mdrPct, settlesToAccountId}
    metadata: jsonb('metadata'),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => ({
    orgStationIdx: index('financial_accounts_org_station_idx').on(t.organizationId, t.stationId),
  }),
);

// Single-entry, signed money ledger. Balance = opening + Σin − Σout. A transfer
// is two linked rows sharing transferId (out of A, in to B) that net to zero.
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id').references(() => stations.id),
    accountId: uuid('account_id')
      .references(() => financialAccounts.id)
      .notNull(),
    direction: varchar('direction', { length: 3 }).notNull(), // 'in' | 'out'
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    entryDate: varchar('entry_date', { length: 10 }).notNull(), // YYYY-MM-DD business date
    // 'OPENING'|'SALE_CASH'|'SALE_CARD'|'COLLECTION'|'EXPENSE'|'SUPPLIER_PAYMENT'
    // |'DEPOSIT'|'TRANSFER'|'SETTLEMENT'|'BANK_CHARGE'|'ADJUSTMENT'
    sourceType: varchar('source_type', { length: 30 }).notNull(),
    sourceId: uuid('source_id'), // originating row (sale/expense/collection/…)
    transferId: uuid('transfer_id'), // links the two rows of a transfer
    businessDayId: uuid('business_day_id').references(() => businessDays.id),
    shiftId: uuid('shift_id').references(() => shifts.id),
    // Payment terminal that carried the money, when applicable (#276).
    terminalId: uuid('terminal_id').references(() => paymentTerminals.id),
    reconciled: boolean('reconciled').default(false).notNull(),
    notes: varchar('notes', { length: 500 }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    accountDateIdx: index('ledger_entries_account_date_idx').on(t.accountId, t.entryDate),
    orgStationIdx: index('ledger_entries_org_station_idx').on(t.organizationId, t.stationId),
    orgStationDateIdx: index('ledger_entries_org_station_date_idx').on(
      t.organizationId,
      t.stationId,
      t.entryDate,
    ),
    sourceIdx: index('ledger_entries_source_idx').on(t.sourceType, t.sourceId),
    transferIdx: index('ledger_entries_transfer_idx').on(t.transferId),
  }),
);

// ----------------------------------------------------
// TRANSACTION & INVENTORY DOMAINS
// ----------------------------------------------------

export const sales = pgTable(
  'sales',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentNumber: varchar('document_number', { length: 100 }).notNull(),
    shiftId: uuid('shift_id')
      .references(() => shifts.id)
      .notNull(),
    businessDayId: uuid('business_day_id')
      .references(() => businessDays.id)
      .notNull(),
    saleType: varchar('sale_type', { length: 50 }).notNull(), // 'Fuel', 'Product', 'Mixed', 'Credit'
    // How the sale was captured: 'READING' (fuel, derived from nozzle readings)
    // or 'POS' (merchandise, entered transactionally).
    captureMechanism: varchar('capture_mechanism', { length: 20 }).default('POS').notNull(),
    // Settlement method for the sale; drives the cash portion of drawer reconciliation.
    paymentMethod: varchar('payment_method', { length: 20 }).default('Cash').notNull(), // 'Cash' | 'Card' | 'UPI' | 'Credit'
    customerId: uuid('customer_id').references(() => customers.id),
    vehicleId: uuid('vehicle_id').references(() => customerVehicles.id),
    // Operator who made the sale (attendant accountability). Set when entered
    // within a shift; folds into that attendant's handover reconciliation.
    attendantId: uuid('attendant_id').references(() => users.id),
    subtotalAmount: numeric('subtotal_amount', { precision: 12, scale: 2 }).notNull(),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull(),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull(),
    // Portion of a cash-recorded sale that was actually paid by card/UPI (Option B):
    // subtracted from the attendant's expected drawer cash; that money is on the
    // terminal rail. Sale paymentMethod stays 'Cash'.
    nonCashAmount: numeric('non_cash_amount', { precision: 12, scale: 2 }).default('0').notNull(),
    // Ad-hoc (unsaved) buyer details for a walk-in bill: { name, phone, gstin, stateCode }.
    // Populated only when the sale is NOT linked to a saved customer; invoices read
    // the bill-to from here when customerId is null.
    buyerDetails: jsonb('buyer_details'),
    notes: varchar('notes', { length: 500 }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => ({
    // A Business Day's Sales (mobile Reports Business Day list, #394).
    businessDayIdx: index('sales_business_day_idx').on(t.businessDayId),
    shiftAttendantIdx: index('sales_shift_attendant_idx').on(t.shiftId, t.attendantId),
  }),
);

export const saleItems = pgTable('sale_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  saleId: uuid('sale_id')
    .references(() => sales.id)
    .notNull(),
  productId: uuid('product_id')
    .references(() => products.id)
    .notNull(),
  quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull(),
  unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull(),
  discountAmount: numeric('discount_amount', { precision: 12, scale: 2 }).default('0').notNull(),
  taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull(),
  // T5 — output-tax split frozen at capture, same column shape as
  // `purchase_items` (input side) and `other_income`. Re-rating a product must
  // never restate a closed period, so the components live on the line rather
  // than being recomputed from the product's current `tax_config`.
  // Fuel is VAT (outside GST) → `vat`; merchandise is GST → cgst+sgst or igst.
  taxCategory: varchar('tax_category', { length: 20 }).default('NON_TAXABLE').notNull(),
  gstRate: numeric('gst_rate', { precision: 5, scale: 2 }),
  vatRate: numeric('vat_rate', { precision: 5, scale: 2 }),
  cessRate: numeric('cess_rate', { precision: 5, scale: 2 }),
  hsnCode: varchar('hsn_code', { length: 50 }),
  taxableAmount: numeric('taxable_amount', { precision: 12, scale: 2 }),
  cgst: numeric('cgst', { precision: 12, scale: 2 }).default('0').notNull(),
  sgst: numeric('sgst', { precision: 12, scale: 2 }).default('0').notNull(),
  igst: numeric('igst', { precision: 12, scale: 2 }).default('0').notNull(),
  vat: numeric('vat', { precision: 12, scale: 2 }).default('0').notNull(),
  cess: numeric('cess', { precision: 12, scale: 2 }).default('0').notNull(),
  lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const stockMovements = pgTable(
  'stock_movements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // Nullable: sale movements occur within a shift; purchase/receipt movements
    // happen against a business day with no shift.
    shiftId: uuid('shift_id').references(() => shifts.id),
    businessDayId: uuid('business_day_id')
      .references(() => businessDays.id)
      .notNull(),
    productId: uuid('product_id')
      .references(() => products.id)
      .notNull(),
    tankId: uuid('tank_id').references(() => tanks.id),
    movementType: varchar('movement_type', { length: 50 }).notNull(), // 'Purchase', 'Sale', 'Adjustment', 'Variance', 'Decantation' (reference_type 'decantation_tank_line', reference_id = tank line id)
    quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull(),
    referenceType: varchar('reference_type', { length: 50 }),
    referenceId: uuid('reference_id'),
    notes: varchar('notes', { length: 500 }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    // A Business Day's stock movements per tank (days of cover on Home, #403).
    businessDayTankIdx: index('stock_movements_business_day_tank_idx').on(
      t.businessDayId,
      t.tankId,
    ),
  }),
);

export const stockVariances = pgTable(
  'stock_variances',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    // Nullable: a dip/physical count is a business-day reconciliation, not a
    // shift-bound event. shift_id is set only for shift-scoped variance capture.
    shiftId: uuid('shift_id').references(() => shifts.id),
    businessDayId: uuid('business_day_id')
      .references(() => businessDays.id)
      .notNull(),
    productId: uuid('product_id')
      .references(() => products.id)
      .notNull(),
    tankId: uuid('tank_id').references(() => tanks.id),
    expectedQuantity: numeric('expected_quantity', { precision: 12, scale: 3 }).notNull(),
    actualQuantity: numeric('actual_quantity', { precision: 12, scale: 3 }).notNull(),
    varianceQuantity: numeric('variance_quantity', { precision: 12, scale: 3 }).notNull(),
    reason: varchar('reason', { length: 255 }),
    note: varchar('note', { length: 500 }),
    approvedBy: uuid('approved_by').references(() => users.id),
    // e.g. { openShiftAtRecording: true } — mid-shift dip, no reconciliation.
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    // A Station's stock variances by Business Day (mobile Insights stock loss, #402).
    orgStationDayIdx: index('stock_variances_org_station_day_idx').on(
      t.organizationId,
      t.stationId,
      t.businessDayId,
    ),
    reasonValid: check(
      'stock_variances_reason_valid',
      sql`${t.reason} IS NULL OR ${t.reason} IN ('Evaporation', 'Leakage', 'Meter Error', 'Spillage', 'Entry Mistake')`,
    ),
  }),
);

// ----------------------------------------------------
// FINANCE DOMAIN
// ----------------------------------------------------

export const expenseCategories = pgTable(
  'expense_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    // Legacy head type: DIRECT | INDIRECT. Reports read the category live.
    nature: varchar('nature', { length: 10 }).default('INDIRECT').notNull(),
    // Canonical category kind: DIRECT | INDIRECT (issue #734).
    kind: varchar('kind', { length: 10 }).default('INDIRECT').notNull(),
    isSystem: boolean('is_system').default(false).notNull(),
  },
  (t) => ({
    orgNameUniq: uniqueIndex('expense_categories_org_name_idx').on(t.organizationId, t.name),
  }),
);

export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentNumber: varchar('document_number', { length: 100 }).default('').notNull(),
    // ADR 0005: office record. Tenancy used to flow via business_day_id, which
    // is dropped; org/station are now explicit for RLS and date-scoped queries.
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    // Station-timezone calendar date (YYYY-MM-DD, same format as business_date).
    entryDate: varchar('entry_date', { length: 10 }).notNull(),
    categoryId: uuid('category_id')
      .references(() => expenseCategories.id)
      .notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    // The money account this record moves; replaces the paid_from enum.
    fundingAccountId: uuid('funding_account_id')
      .references(() => financialAccounts.id)
      .notNull(),
    // Payment terminal used, when paid via card/UPI at a terminal (#276).
    terminalId: uuid('terminal_id').references(() => paymentTerminals.id),
    affectsDrawer: boolean('affects_drawer').default(true).notNull(),
    description: varchar('description', { length: 255 }),
    parentExpenseId: uuid('parent_expense_id'),
    adjustmentReason: varchar('adjustment_reason', { length: 255 }),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(), // 'ACTIVE', 'ADJUSTMENT', 'VOIDED'
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => ({
    orgStationEntryDateIdx: index('expenses_org_station_entry_date_idx').on(
      t.organizationId,
      t.stationId,
      t.entryDate,
    ),
  }),
);

// ----------------------------------------------------
// OTHER / INDIRECT INCOME (Phase FI)
// ----------------------------------------------------

// Income categories mirror expense categories, plus an optional per-category
// tax_config (GST treatment) so income tax handling is extensible without a
// schema change. Keep the seeded set minimal (Rental, Parking, Commission, …).
export const incomeCategories = pgTable(
  'income_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    // Optional GST/tax treatment, e.g. { gst_rate: 18, hsn_code: '996601', price_inclusive: true }.
    taxConfig: jsonb('tax_config'),
    // Legacy head type: DIRECT | INDIRECT. Reports read the category live.
    nature: varchar('nature', { length: 10 }).default('INDIRECT').notNull(),
    // Canonical category kind: DIRECT | INDIRECT (issue #734).
    kind: varchar('kind', { length: 10 }).default('INDIRECT').notNull(),
    isSystem: boolean('is_system').default(false).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
  },
  (t) => ({
    orgNameUniq: uniqueIndex('income_categories_org_name_idx').on(t.organizationId, t.name),
  }),
);

// Non-operating / indirect income (tanker rental, truck parking, commission,
// scrap, interest, …). Office record (ADR 0005): entry-date anchored, money
// lands in funding_account_id.
export const otherIncome = pgTable(
  'other_income',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentNumber: varchar('document_number', { length: 100 }).default('').notNull(),
    // ADR 0005: office record. Tenancy used to flow via business_day_id, which
    // is dropped; org/station are now explicit for RLS and date-scoped queries.
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    // Station-timezone calendar date (YYYY-MM-DD, same format as business_date).
    entryDate: varchar('entry_date', { length: 10 }).notNull(),
    categoryId: uuid('category_id')
      .references(() => incomeCategories.id)
      .notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    // The money account this record moves; replaces the received_into enum.
    fundingAccountId: uuid('funding_account_id')
      .references(() => financialAccounts.id)
      .notNull(),
    // Payment terminal used, when received via card/UPI at a terminal (#276).
    terminalId: uuid('terminal_id').references(() => paymentTerminals.id),
    affectsDrawer: boolean('affects_drawer').default(true).notNull(),
    payer: varchar('payer', { length: 255 }),
    referenceType: varchar('reference_type', { length: 50 }),
    referenceId: uuid('reference_id'),
    description: varchar('description', { length: 500 }),
    // FI4 — GST on income. Computed at capture from the category's `tax_config`
    // (rate + HSN/SAC) and frozen here so the split never drifts when a category
    // is later re-rated. `amount` stays the money actually received; when the
    // category is priced tax-inclusive, `taxable_amount` = amount − tax.
    // Mirrors `purchase_items`: rate + HSN as explicit columns (returns group by
    // them), money components as numerics (they are SUMmed), and only the residual
    // audit evidence in JSONB — per the metadata rule.
    taxCategory: varchar('tax_category', { length: 20 }).default('NON_TAXABLE').notNull(), // 'GST' | 'EXEMPT' | 'NON_TAXABLE'
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 }),
    cessRate: numeric('cess_rate', { precision: 5, scale: 2 }),
    hsnCode: varchar('hsn_code', { length: 50 }),
    taxableAmount: numeric('taxable_amount', { precision: 12, scale: 2 }),
    cgst: numeric('cgst', { precision: 12, scale: 2 }).default('0').notNull(),
    sgst: numeric('sgst', { precision: 12, scale: 2 }).default('0').notNull(),
    igst: numeric('igst', { precision: 12, scale: 2 }).default('0').notNull(),
    cess: numeric('cess', { precision: 12, scale: 2 }).default('0').notNull(),
    // Residual evidence only: { inclusive, supplier_state, buyer_state }.
    taxSnapshot: jsonb('tax_snapshot'),
    status: varchar('status', { length: 20 }).default('ACTIVE').notNull(), // 'ACTIVE' | 'VOIDED'
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => ({
    orgStationEntryDateIdx: index('other_income_org_station_entry_date_idx').on(
      t.organizationId,
      t.stationId,
      t.entryDate,
    ),
    categoryIdx: index('other_income_category_idx').on(t.categoryId),
  }),
);

export const collections = pgTable(
  'collections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentNumber: varchar('document_number', { length: 100 }).notNull(),
    // ADR 0005: office record. Tenancy used to flow via business_day_id, which
    // is dropped; org/station are now explicit for RLS and date-scoped queries.
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    // Station-timezone calendar date (YYYY-MM-DD, same format as business_date).
    entryDate: varchar('entry_date', { length: 10 }).notNull(),
    customerId: uuid('customer_id')
      .references(() => customers.id)
      .notNull(),
    vehicleId: uuid('vehicle_id').references(() => customerVehicles.id),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    paymentMethod: varchar('payment_method', { length: 50 }).notNull(),
    // The money account this record moves; replaces method→account inference.
    fundingAccountId: uuid('funding_account_id')
      .references(() => financialAccounts.id)
      .notNull(),
    // Payment terminal used, when collected via card/UPI at a terminal (#276).
    terminalId: uuid('terminal_id').references(() => paymentTerminals.id),
    notes: varchar('notes', { length: 500 }),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    orgStationEntryDateIdx: index('collections_org_station_entry_date_idx').on(
      t.organizationId,
      t.stationId,
      t.entryDate,
    ),
    orgCustomerEntryDateIdx: index('collections_org_customer_entry_date_idx').on(
      t.organizationId,
      t.customerId,
      t.entryDate,
    ),
  }),
);

export const purchases = pgTable(
  'purchases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentNumber: varchar('document_number', { length: 100 }).notNull(),
    // Nullable: product purchases anchor to a business day; Fuel Purchases anchor
    // to `entryDate` instead (ADR 0007). CHECK purchases_has_anchor needs one.
    businessDayId: uuid('business_day_id').references(() => businessDays.id),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    entryDate: varchar('entry_date', { length: 10 }),
    supplierId: uuid('supplier_id')
      .references(() => suppliers.id)
      .notNull(),
    invoiceNumber: varchar('invoice_number', { length: 100 }),
    // `amount` is the grand total (tax inclusive) = the supplier payable.
    // The tax breakup below is denormalised from purchase_items for invoice/ITC reporting.
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    taxableAmount: numeric('taxable_amount', { precision: 12, scale: 2 }).default('0').notNull(),
    cgstTotal: numeric('cgst_total', { precision: 12, scale: 2 }).default('0').notNull(),
    sgstTotal: numeric('sgst_total', { precision: 12, scale: 2 }).default('0').notNull(),
    igstTotal: numeric('igst_total', { precision: 12, scale: 2 }).default('0').notNull(),
    vatTotal: numeric('vat_total', { precision: 12, scale: 2 }).default('0').notNull(),
    cessTotal: numeric('cess_total', { precision: 12, scale: 2 }).default('0').notNull(),
    notes: varchar('notes', { length: 500 }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    hasAnchor: check(
      'purchases_has_anchor',
      sql`${t.businessDayId} IS NOT NULL OR ${t.entryDate} IS NOT NULL`,
    ),
    orgStationEntryDateIdx: index('purchases_org_station_entry_date_idx').on(
      t.organizationId,
      t.stationId,
      t.entryDate,
    ),
  }),
);

// Line items of a purchase (supplier tax invoice). Each line updates inventory
// for its product and carries its own computed tax breakup. Fuel lines may split
// the received quantity across destination tanks via `tankAllocations`.
export const purchaseItems = pgTable(
  'purchase_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    purchaseId: uuid('purchase_id')
      .references(() => purchases.id)
      .notNull(),
    productId: uuid('product_id')
      .references(() => products.id)
      .notNull(),
    quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull(),
    unitPrice: numeric('unit_price', { precision: 12, scale: 4 }).notNull(), // pre-tax rate
    taxCategory: varchar('tax_category', { length: 20 }).default('GST').notNull(),
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 }),
    vatRate: numeric('vat_rate', { precision: 5, scale: 2 }),
    cessRate: numeric('cess_rate', { precision: 5, scale: 2 }),
    hsnCode: varchar('hsn_code', { length: 50 }),
    taxableAmount: numeric('taxable_amount', { precision: 12, scale: 2 }).notNull(),
    cgst: numeric('cgst', { precision: 12, scale: 2 }).default('0').notNull(),
    sgst: numeric('sgst', { precision: 12, scale: 2 }).default('0').notNull(),
    igst: numeric('igst', { precision: 12, scale: 2 }).default('0').notNull(),
    vat: numeric('vat', { precision: 12, scale: 2 }).default('0').notNull(),
    cess: numeric('cess', { precision: 12, scale: 2 }).default('0').notNull(),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),
    tankAllocations: jsonb('tank_allocations'),
    // Invoice density at 15 °C (kg/m³) on fuel lines.
    invoiceDensity: numeric('invoice_density', { precision: 7, scale: 2 }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    purchaseIdIdx: index('purchase_items_purchase_id_idx').on(t.purchaseId),
    productIdIdx: index('purchase_items_product_id_idx').on(t.productId),
  }),
);

// ----------------------------------------------------
// DECANTATION & DENSITY (ADR 0007)
// ----------------------------------------------------

// One tanker visit. Anchored to a business day (no shift).
export const decantations = pgTable(
  'decantations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    businessDayId: uuid('business_day_id')
      .references(() => businessDays.id)
      .notNull(),
    documentNumber: varchar('document_number', { length: 100 }).notNull(), // DEC-000001
    tankerNumber: varchar('tanker_number', { length: 50 }).notNull(),
    driverName: varchar('driver_name', { length: 100 }),
    unloadStartedAt: timestamp('unload_started_at'),
    unloadEndedAt: timestamp('unload_ended_at'),
    chambersChecked: boolean('chambers_checked').default(false).notNull(),
    // DRAFT | PENDING_MEASUREMENT | MEASURED
    status: varchar('status', { length: 30 }).default('PENDING_MEASUREMENT').notNull(),
    // [{ code, tankLineId?, chamberNo?, message }]; codes DENSITY_OUT_OF_TOLERANCE |
    // TANKER_SHORT | CHAMBER_NOT_EMPTIED | EARLY_AFTER_DIP
    flags: jsonb('flags').default([]).notNull(),
    notes: varchar('notes', { length: 500 }),
    recordedBy: uuid('recorded_by').references(() => users.id),
    metadata: jsonb('metadata').default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => ({
    orgStationDayIdx: index('decantations_org_station_day_idx').on(
      t.organizationId,
      t.stationId,
      t.businessDayId,
    ),
    stationStatusIdx: index('decantations_station_status_idx').on(t.stationId, t.status),
  }),
);

export const decantationTankLines = pgTable(
  'decantation_tank_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    decantationId: uuid('decantation_id')
      .references(() => decantations.id)
      .notNull(),
    tankId: uuid('tank_id')
      .references(() => tanks.id)
      .notNull(),
    productId: uuid('product_id')
      .references(() => products.id)
      .notNull(),
    beforeDip: numeric('before_dip', { precision: 12, scale: 3 }).notNull(), // litres
    beforeDipAt: timestamp('before_dip_at'),
    observedDensity: numeric('observed_density', { precision: 7, scale: 2 }),
    observedTempC: numeric('observed_temp_c', { precision: 5, scale: 2 }),
    roDensity: numeric('ro_density', { precision: 7, scale: 2 }), // RO Density at 15 °C
    afterDip: numeric('after_dip', { precision: 12, scale: 3 }),
    afterDipAt: timestamp('after_dip_at'),
    salesDuring: numeric('sales_during', { precision: 12, scale: 3 }).default('0').notNull(),
    receivedQty: numeric('received_qty', { precision: 12, scale: 3 }),
    // AFTER_DIP | TANK_DIP
    measuredBy: varchar('measured_by', { length: 20 }),
    // stock_variances id of the resolving routine Tank Dip
    measurementRefId: uuid('measurement_ref_id'),
    measuredAt: timestamp('measured_at'),
    // PENDING_MEASUREMENT | MEASURED
    status: varchar('status', { length: 30 }).default('PENDING_MEASUREMENT').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => ({
    decantationIdx: index('decantation_tank_lines_decantation_idx').on(t.decantationId),
    tankStatusIdx: index('decantation_tank_lines_org_station_tank_status_idx').on(
      t.organizationId,
      t.stationId,
      t.tankId,
      t.status,
    ),
  }),
);

export const decantationChambers = pgTable(
  'decantation_chambers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    decantationId: uuid('decantation_id')
      .references(() => decantations.id)
      .notNull(),
    tankLineId: uuid('tank_line_id').references(() => decantationTankLines.id),
    chamberNo: integer('chamber_no').notNull(),
    capacityL: numeric('capacity_l', { precision: 12, scale: 3 }),
    sealOk: boolean('seal_ok'),
    mark: varchar('mark', { length: 10 }), // OK | SHORT | EXCESS
    dipMm: numeric('dip_mm', { precision: 8, scale: 1 }),
    emptied: boolean('emptied'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    decantationChamberUniq: uniqueIndex('decantation_chambers_decantation_chamber_uniq').on(
      t.decantationId,
      t.chamberNo,
    ),
  }),
);

// Per-product link between a Decantation and its Fuel Purchase invoice, with the
// per-invoice variance (received − invoice; + Excess, − Short).
export const decantationPurchases = pgTable(
  'decantation_purchases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    decantationId: uuid('decantation_id')
      .references(() => decantations.id)
      .notNull(),
    purchaseId: uuid('purchase_id')
      .references(() => purchases.id)
      .notNull(),
    productId: uuid('product_id')
      .references(() => products.id)
      .notNull(),
    receivedQty: numeric('received_qty', { precision: 12, scale: 3 }),
    invoiceQty: numeric('invoice_qty', { precision: 12, scale: 3 }),
    varianceQty: numeric('variance_qty', { precision: 12, scale: 3 }),
    varianceComputedAt: timestamp('variance_computed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => ({
    decantationProductUniq: uniqueIndex('decantation_purchases_decantation_product_uniq').on(
      t.decantationId,
      t.productId,
    ),
    purchaseIdx: index('decantation_purchases_purchase_idx').on(t.purchaseId),
  }),
);

// Product density register (#471).
export const densityReadings = pgTable(
  'density_readings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    businessDate: varchar('business_date', { length: 10 }).notNull(), // resolveBusinessDate
    productId: uuid('product_id')
      .references(() => products.id)
      .notNull(),
    kind: varchar('kind', { length: 20 }).notNull(), // MORNING | ADHOC | DECANTATION
    sampledFrom: varchar('sampled_from', { length: 10 }), // NOZZLE | TANK
    tankId: uuid('tank_id').references(() => tanks.id),
    nozzleId: uuid('nozzle_id').references(() => nozzles.id),
    entryMethod: varchar('entry_method', { length: 20 }).notNull(), // HYDROMETER | DIRECT_15
    observedDensity: numeric('observed_density', { precision: 7, scale: 2 }),
    observedTempC: numeric('observed_temp_c', { precision: 5, scale: 2 }),
    density15: numeric('density_15', { precision: 7, scale: 2 }).notNull(),
    decantationTankLineId: uuid('decantation_tank_line_id').references(
      () => decantationTankLines.id,
    ),
    flags: jsonb('flags').default([]).notNull(), // e.g. UNEXPLAINED_JUMP
    recordedBy: uuid('recorded_by').references(() => users.id),
    recordedAt: timestamp('recorded_at').defaultNow().notNull(),
    metadata: jsonb('metadata').default({}), // formulaVersion
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    productRecordedIdx: index('density_readings_org_station_product_recorded_idx').on(
      t.organizationId,
      t.stationId,
      t.productId,
      t.recordedAt,
    ),
    dateIdx: index('density_readings_org_station_date_idx').on(
      t.organizationId,
      t.stationId,
      t.businessDate,
    ),
  }),
);

// ----------------------------------------------------
// INVOICING DOMAIN (Phase T4)
// ----------------------------------------------------

// Outbound B2B GST tax invoices. Immutable snapshot of the buyer/supplier
// identity + CGST/SGST/IGST split + priced lines at issue time; numbered by a
// gapless per-FY-per-GSTIN series.
export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id').references(() => stations.id),
    saleId: uuid('sale_id').references(() => sales.id),
    invoiceNumber: varchar('invoice_number', { length: 50 }).notNull(),
    financialYear: varchar('financial_year', { length: 9 }).notNull(), // '2026-27'
    issuedDate: varchar('issued_date', { length: 10 }).notNull(), // YYYY-MM-DD (business date)
    buyerCustomerId: uuid('buyer_customer_id').references(() => customers.id),
    buyerName: varchar('buyer_name', { length: 255 }),
    buyerGstin: varchar('buyer_gstin', { length: 20 }),
    buyerStateCode: varchar('buyer_state_code', { length: 2 }),
    interState: boolean('inter_state').default(false).notNull(),
    taxableAmount: numeric('taxable_amount', { precision: 12, scale: 2 }).default('0').notNull(),
    cgstTotal: numeric('cgst_total', { precision: 12, scale: 2 }).default('0').notNull(),
    sgstTotal: numeric('sgst_total', { precision: 12, scale: 2 }).default('0').notNull(),
    igstTotal: numeric('igst_total', { precision: 12, scale: 2 }).default('0').notNull(),
    vatTotal: numeric('vat_total', { precision: 12, scale: 2 }).default('0').notNull(),
    cessTotal: numeric('cess_total', { precision: 12, scale: 2 }).default('0').notNull(),
    roundOff: numeric('round_off', { precision: 12, scale: 2 }).default('0').notNull(),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).default('0').notNull(),
    snapshotData: jsonb('snapshot_data').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    orgNumberUniq: uniqueIndex('invoices_org_number_uniq').on(t.organizationId, t.invoiceNumber),
    saleUniq: uniqueIndex('invoices_sale_uniq')
      .on(t.saleId)
      .where(sql`"sale_id" IS NOT NULL`),
    orgFyIdx: index('invoices_org_fy_idx').on(t.organizationId, t.financialYear),
    stationIdx: index('invoices_station_idx').on(t.stationId),
  }),
);

// Generic gapless document numbering store (per org + doc type + scope + FY).
// `scope` is the sub-series key (e.g. supplier GSTIN for invoices), '' if N/A.
// Stores only the last issued number per counter.
export const documentSequences = pgTable(
  'document_sequences',
  {
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    docType: varchar('doc_type', { length: 30 }).default('INVOICE').notNull(),
    scope: varchar('scope', { length: 40 }).default('').notNull(),
    financialYear: varchar('financial_year', { length: 9 }).default('').notNull(),
    lastNumber: integer('last_number').default(0).notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.organizationId, t.docType, t.scope, t.financialYear] }),
  }),
);

// ----------------------------------------------------
// REPORTING, AUDIT & SYNC DOMAINS
// ----------------------------------------------------

export const shiftSummaries = pgTable(
  'shift_summaries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    shiftId: uuid('shift_id')
      .references(() => shifts.id)
      .notNull(),
    snapshotData: jsonb('snapshot_data').notNull(),
    generatedAt: timestamp('generated_at').defaultNow().notNull(),
  },
  (t) => ({
    shiftIdx: index('shift_summaries_shift_idx').on(t.shiftId),
  }),
);

export const dssrSnapshots = pgTable(
  'dssr_snapshots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    businessDate: varchar('business_date', { length: 10 }).notNull(), // YYYY-MM-DD
    snapshotData: jsonb('snapshot_data').notNull(),
    generatedAt: timestamp('generated_at').defaultNow().notNull(),
  },
  (t) => ({
    // Date-range reads of a Station's sealed days (Insights, range DSSR).
    orgStationDateIdx: index('dssr_snapshots_org_station_date_idx').on(
      t.organizationId,
      t.stationId,
      t.businessDate,
    ),
  }),
);

export const partyBalanceSnapshots = pgTable(
  'party_balance_snapshots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    businessDate: varchar('business_date', { length: 10 }).notNull(), // YYYY-MM-DD
    totalDebtors: numeric('total_debtors', { precision: 14, scale: 2 }).notNull(),
    totalPayables: numeric('total_payables', { precision: 14, scale: 2 }).notNull(),
    perParty: jsonb('per_party').notNull(),
    generatedAt: timestamp('generated_at').defaultNow().notNull(),
  },
  (t) => ({
    orgStationDateUnique: uniqueIndex('party_balance_snapshots_org_station_date_uniq').on(
      t.organizationId,
      t.stationId,
      t.businessDate,
    ),
  }),
);

// Canonical append-only business-event log (Handbook Vol. 4). Mirrors the
// DomainEvent envelope in @pump/core. Audit log + sync/replay source; business
// tables remain the query-optimized projections.
export const events = pgTable(
  'events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: uuid('event_id').notNull().unique(),
    eventType: varchar('event_type', { length: 100 }).notNull(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id').references(() => stations.id),
    businessDayId: uuid('business_day_id').references(() => businessDays.id),
    aggregateType: varchar('aggregate_type', { length: 100 }).notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    version: integer('version').default(1).notNull(),
    occurredAt: timestamp('occurred_at').notNull(),
    recordedAt: timestamp('recorded_at').defaultNow().notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    correlationId: uuid('correlation_id'),
    causationId: uuid('causation_id'),
    payload: jsonb('payload').notNull(),
    metadata: jsonb('metadata').default({}).notNull(),
  },
  (t) => ({
    activityPrimaryTimelineIdx: index('events_activity_primary_timeline_idx')
      .on(t.organizationId, desc(t.recordedAt), desc(t.eventId))
      .where(
        sql`${t.correlationId} IS NULL OR (${t.metadata} -> 'grouping' ->> 'role') = 'primary'`,
      ),
    activityCorrelationDetailIdx: index('events_activity_correlation_detail_idx')
      .on(t.organizationId, t.correlationId, t.occurredAt, t.eventId)
      .where(sql`${t.correlationId} IS NOT NULL`),
    activityPrimaryCorrelationUniq: uniqueIndex('events_activity_primary_correlation_uniq')
      .on(t.organizationId, t.correlationId)
      .where(
        sql`${t.correlationId} IS NOT NULL AND (${t.metadata} -> 'grouping' ->> 'role') = 'primary'`,
      ),
  }),
);

// Caches the result of a mutating request keyed by a client-supplied
// Idempotency-Key header, so retries (after a timeout or offline replay) return
// the original response instead of duplicating the write.
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    idempotencyKey: varchar('idempotency_key', { length: 255 }).notNull(),
    requestPath: varchar('request_path', { length: 255 }),
    // Actor + canonical body hash: replay only for the same user resending the
    // same request content; anything else conflicts.
    actorId: uuid('actor_id'),
    requestHash: varchar('request_hash', { length: 64 }),
    responseStatus: integer('response_status'),
    responseBody: jsonb('response_body'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    orgIdx: index('idempotency_keys_org_idx').on(t.organizationId),
    orgKeyUniq: uniqueIndex('idempotency_keys_org_key_uniq').on(t.organizationId, t.idempotencyKey),
  }),
);

export const fuelPrices = pgTable('fuel_prices', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .references(() => organizations.id)
    .notNull(),
  stationId: uuid('station_id')
    .references(() => stations.id)
    .notNull(),
  productId: uuid('product_id')
    .references(() => products.id)
    .notNull(),
  price: numeric('price', { precision: 10, scale: 2 }).notNull(),
  effectiveFrom: timestamp('effective_from').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const attendantHandovers = pgTable(
  'attendant_handovers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    shiftId: uuid('shift_id')
      .references(() => shifts.id)
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull(),
    duId: uuid('du_id')
      .references(() => dispenserUnits.id)
      .notNull(),
    cashHandedOver: numeric('cash_handed_over', { precision: 12, scale: 2 }).default('0').notNull(),
    cardHandedOver: numeric('card_handed_over', { precision: 12, scale: 2 }).default('0').notNull(),
    upiHandedOver: numeric('upi_handed_over', { precision: 12, scale: 2 }).default('0').notNull(),
    creditHandedOver: numeric('credit_handed_over', { precision: 12, scale: 2 })
      .default('0')
      .notNull(),
    testingVolume: numeric('testing_volume', { precision: 10, scale: 3 }).default('0').notNull(),
    expectedSales: numeric('expected_sales', { precision: 12, scale: 2 }).default('0').notNull(),
    // ADR 0005 (#278): per-attendant drawer reconciliation inputs.
    openingFloat: numeric('opening_float', { precision: 12, scale: 2 }).default('0').notNull(),
    cashDrops: numeric('cash_drops', { precision: 12, scale: 2 }).default('0').notNull(),
    // #852/#853: staged rupee totals (cash paid from drawer & stock own use valued at selling price).
    drawerExpenseTotal: numeric('drawer_expense_total', { precision: 12, scale: 2 })
      .default('0')
      .notNull(),
    ownUseTotal: numeric('own_use_total', { precision: 12, scale: 2 }).default('0').notNull(),
    expectedCash: numeric('expected_cash', { precision: 12, scale: 2 }).default('0').notNull(),
    varianceAmount: numeric('variance_amount', { precision: 12, scale: 2 }).default('0').notNull(),
    denominationCount: jsonb('denomination_count').$type<Record<string, number>>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    currentHandoverUniq: uniqueIndex('attendant_handovers_org_station_shift_user_du_uniq').on(
      t.organizationId,
      t.stationId,
      t.shiftId,
      t.userId,
      t.duId,
    ),
  }),
);

// Staged at handover. Only cash expenses link to an office expense at shift close.
export const handoverExpenses = pgTable(
  'handover_expenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    shiftId: uuid('shift_id')
      .references(() => shifts.id)
      .notNull(),
    handoverId: uuid('handover_id')
      .references(() => attendantHandovers.id, { onDelete: 'cascade' })
      .notNull(),
    duId: uuid('du_id')
      .references(() => dispenserUnits.id)
      .notNull(),
    attendantId: uuid('attendant_id')
      .references(() => users.id)
      .notNull(),
    mode: varchar('mode', { length: 24, enum: ['CASH_DRAWER', 'STOCK_OWN_USE'] }).notNull(),
    categoryId: uuid('category_id')
      .references(() => expenseCategories.id)
      .notNull(),
    productId: uuid('product_id').references(() => products.id),
    nozzleId: uuid('nozzle_id').references(() => nozzles.id),
    quantity: numeric('quantity', { precision: 12, scale: 3 }),
    unitPrice: numeric('unit_price', { precision: 10, scale: 2 }),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    vehicleNumber: varchar('vehicle_number', { length: 40 }),
    note: text('note'),
    postedExpenseId: uuid('posted_expense_id').references(() => expenses.id),
    createdBy: uuid('created_by')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    handoverIdx: index('handover_expenses_handover_idx').on(t.handoverId),
    shiftIdx: index('handover_expenses_org_station_shift_idx').on(
      t.organizationId,
      t.stationId,
      t.shiftId,
    ),
    modeValid: check(
      'handover_expenses_mode_valid',
      sql`${t.mode} = 'CASH_DRAWER' OR (${t.mode} = 'STOCK_OWN_USE' AND ${t.productId} IS NOT NULL AND ${t.quantity} IS NOT NULL)`,
    ),
  }),
);

// Per-terminal card/UPI breakdown captured within an attendant handover. The
// parent handover's card/upi aggregates are the sum of these rows when present.
export const handoverTerminalEntries = pgTable(
  'handover_terminal_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    handoverId: uuid('handover_id')
      .references(() => attendantHandovers.id, { onDelete: 'cascade' })
      .notNull(),
    shiftId: uuid('shift_id')
      .references(() => shifts.id)
      .notNull(),
    terminalId: uuid('terminal_id')
      .references(() => paymentTerminals.id)
      .notNull(),
    duId: uuid('du_id').references(() => dispenserUnits.id),
    cardAmount: numeric('card_amount', { precision: 12, scale: 2 }).default('0').notNull(),
    upiAmount: numeric('upi_amount', { precision: 12, scale: 2 }).default('0').notNull(),
    batchRef: varchar('batch_ref', { length: 100 }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    handoverIdx: index('handover_terminal_entries_handover_idx').on(t.handoverId),
    shiftIdx: index('handover_terminal_entries_shift_idx').on(t.shiftId),
  }),
);

// ----------------------------------------------------
// ORGANIZATION ACCESS (Phase E)
// ----------------------------------------------------

/**
 * Append-only history of Product Capability grants. A revocation closes the
 * active row; regranting inserts a new one, so each access period stays
 * visible. Actor columns are platform snapshots, not tenant `users` FKs.
 * Tenant database roles cannot read this table — clients receive only the
 * effective, role-filtered Access Document.
 */
export const organizationCapabilityGrants = pgTable(
  'organization_capability_grants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    capabilityKey: varchar('capability_key', { length: 100 }).notNull(),
    grantedBySubject: varchar('granted_by_subject', { length: 255 }),
    grantedByEmail: varchar('granted_by_email', { length: 255 }).notNull(),
    reason: varchar('reason', { length: 500 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBySubject: varchar('revoked_by_subject', { length: 255 }),
    revokedByEmail: varchar('revoked_by_email', { length: 255 }),
  },
  (t) => ({
    orgIdx: index('organization_capability_grants_org_idx').on(t.organizationId),
    // At most one active grant per Organization and capability.
    activeUniq: uniqueIndex('organization_capability_grants_active_uniq')
      .on(t.organizationId, t.capabilityKey)
      .where(sql`${t.revokedAt} IS NULL`),
  }),
);

/**
 * Append-only history of Limit overrides. An active override replaces the
 * Product Plan value; changing it closes the old row and inserts a new one
 * rather than editing history in place.
 */
export const organizationLimitOverrides = pgTable(
  'organization_limit_overrides',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    limitKey: varchar('limit_key', { length: 100 }).notNull(),
    value: integer('value').notNull(),
    assignedBySubject: varchar('assigned_by_subject', { length: 255 }),
    assignedByEmail: varchar('assigned_by_email', { length: 255 }).notNull(),
    /** Required for manual overrides: support must be able to explain the contract. */
    reason: varchar('reason', { length: 500 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBySubject: varchar('revoked_by_subject', { length: 255 }),
    revokedByEmail: varchar('revoked_by_email', { length: 255 }),
  },
  (t) => ({
    orgIdx: index('organization_limit_overrides_org_idx').on(t.organizationId),
    activeUniq: uniqueIndex('organization_limit_overrides_active_uniq')
      .on(t.organizationId, t.limitKey)
      .where(sql`${t.revokedAt} IS NULL`),
    positiveValue: check('organization_limit_overrides_value_positive', sql`${t.value} > 0`),
  }),
);
