import { z } from 'zod';
import { invalidTypeError } from '../utils/zod-messages.js';
import { partialUpdate } from '../utils/partial-update.js';
import { normalizeIndianMobile, INDIAN_MOBILE_MESSAGE } from '../utils/phone-auth.js';
import { isValidBusinessDate } from '../utils/business-date.js';
import { decantationSettingsSchema } from '../utils/decantation-settings.js';
import { tankLevelSettingsSchema } from '../utils/tank-level.js';
import { stockVarianceTolerancePctSchema } from '../utils/stock-variance.js';

const timeStringSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Time must be in HH:MM format');

const weekdaySchema = z.enum([
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
]);

export type OpenShiftBusinessDayState =
  | 'OPEN'
  | 'CLOSED'
  | 'NOT_CREATED'
  | 'UNKNOWN'
  | 'UNAVAILABLE';

export function createOpenShiftFormSchema(
  currentBusinessDate: string,
  businessDayState: OpenShiftBusinessDayState,
) {
  return z
    .object({
      shiftTemplateId: z.string().min(1, 'Choose a shift template'),
      businessDate: z.string().refine(isValidBusinessDate, 'Choose a valid Business Date'),
    })
    .superRefine((values, ctx) => {
      if (values.businessDate > currentBusinessDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['businessDate'],
          message: 'Future Business Dates are unavailable',
        });
      } else if (businessDayState === 'CLOSED') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['businessDate'],
          message: 'This Business Day is closed',
        });
      } else if (businessDayState === 'UNKNOWN' || businessDayState === 'UNAVAILABLE') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['businessDate'],
          message: 'Business Day status is unavailable',
        });
      }
    });
}

export type OpenShiftFormValues = z.input<ReturnType<typeof createOpenShiftFormSchema>>;

export const organizationSchema = z.object({
  name: z.string().min(2, 'Organization name must be at least 2 characters'),
  subscriptionPlan: z.string().default('CORE'),
  subscriptionStatus: z.string().default('ACTIVE'),
});

/** Owner-editable organization profile (name + legal/branding metadata). */
export const organizationUpdateSchema = z.object({
  name: z.string().min(2, 'Organization name must be at least 2 characters').max(255),
  metadata: z
    .object({
      legalName: z.string().max(255).optional().nullable(),
      gstin: z.string().max(15).optional().nullable(),
      pan: z.string().max(10).optional().nullable(),
      stateCode: z.string().max(2).optional().nullable(),
      address: z.string().max(500).optional().nullable(),
      phone: z.string().max(50).optional().nullable(),
      email: z.string().email('Invalid email address').or(z.literal('')).optional().nullable(),
    })
    .optional()
    .nullable(),
});
export type OrganizationUpdateValues = z.infer<typeof organizationUpdateSchema>;

export const stationSchema = z.object({
  name: z.string().min(2, 'Station name must be at least 2 characters'),
  code: z.string().min(2, 'Station code must be at least 2 characters').toUpperCase(),
  address: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
  settings: z
    .object({
      shift_grace_minutes: z.number().int().min(0).default(15),
      shift_lock_grace_days: z.number().int().min(0).default(3),
      offline_warning_days: z.number().int().min(1).default(3),
      offline_critical_days: z.number().int().min(1).default(7),
      business_day_starts_at: timeStringSchema.optional(),
      timezone: z.string().min(1).optional(),
      operating_schedule: z
        .object({
          isTwentyFourSeven: z.boolean(),
          days: z
            .array(
              z.object({
                day: weekdaySchema,
                isOpen: z.boolean(),
                openTime: timeStringSchema,
                closeTime: timeStringSchema,
              }),
            )
            .optional(),
        })
        .optional(),
      pending_opening_stock_seed: z
        .array(
          z.object({
            tankId: z.string().guid('Invalid tank ID'),
            productId: z.string().guid('Invalid product ID'),
            quantity: z.number().nonnegative('Opening quantity must be non-negative'),
          }),
        )
        .optional()
        .nullable(),
      legal: z
        .object({
          legalName: z.string().optional().nullable(),
          gstin: z.string().max(15).optional().nullable(),
          stateCode: z.string().max(2).optional().nullable(),
          addressLine: z.string().optional().nullable(),
          pincode: z.string().max(6).optional().nullable(),
          roCode: z.string().optional().nullable(),
          contact: z.string().optional().nullable(),
        })
        .optional()
        .nullable(),
      fuel_brand: z.string().optional().nullable(),
      logo_data_url: z.string().optional().nullable(),
      report_config: z
        .object({
          shiftSummary: z.array(z.string()).optional(),
          dssr: z.array(z.string()).optional(),
          attendantReport: z.array(z.string()).optional(),
          paper: z.enum(['A4', 'LETTER']).optional(),
          showLogo: z.boolean().optional(),
          showStationLogo: z.boolean().optional(),
        })
        .optional()
        .nullable(),
      /** Tank-level thresholds (#520); `resolveTankLevelSettings` reads them. */
      tankLevels: tankLevelSettingsSchema.optional(),
      stock_variance_tolerance_pct: stockVarianceTolerancePctSchema.optional(),
      ...decantationSettingsSchema.shape,
    })
    .default({
      shift_grace_minutes: 15,
      shift_lock_grace_days: 3,
      offline_warning_days: 3,
      offline_critical_days: 7,
    }),
  onboardingStatus: z
    .enum(['NOT_STARTED', 'IN_PROGRESS', 'READY_FOR_OPERATIONS'])
    .default('NOT_STARTED'),
  isActive: z.boolean().default(true),
});

/** Updates carry only submitted settings; creation defaults would overwrite concurrent edits. */
export const stationUpdateSchema = partialUpdate(stationSchema).extend({
  settings: partialUpdate(stationSchema.shape.settings.removeDefault()).optional(),
});

/** The rule for any password an Owner or Manager sets for a login (create, reset, app access). */
export const LOGIN_PASSWORD_MIN_LENGTH = 8;
export const loginPasswordSchema = z
  .string()
  .min(
    LOGIN_PASSWORD_MIN_LENGTH,
    `Password must be at least ${LOGIN_PASSWORD_MIN_LENGTH} characters`,
  );

export const userBaseSchema = z.object({
  fullName: z.string().min(2, 'Full name must be at least 2 characters'),
  email: z.string().email('Invalid email address').or(z.literal('')).optional().nullable(),
  /** Blank, or a valid Indian mobile in any common spelling (#300). */
  phone: z
    .string()
    .refine((v) => v.trim() === '' || normalizeIndianMobile(v) !== null, INDIAN_MOBILE_MESSAGE)
    .optional()
    .nullable(),
  role: z.enum(['Owner', 'Manager', 'Accountant', 'Staff', 'Attendant']).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
  /** When true, provision a login account (needs an identity + password). */
  enableAppAccess: z.boolean().optional(),
  /** Owner-set password used when provisioning a login account. */
  password: loginPasswordSchema.optional().nullable(),
  stationIds: z.array(z.string()).optional(),
});

export const userSchema = userBaseSchema.superRefine((val, ctx) => {
  if (!val.enableAppAccess) return;
  const hasEmail = !!(val.email && val.email.trim() !== '');
  const hasPhone = !!(val.phone && val.phone.trim() !== '');
  if (!hasEmail && !hasPhone) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['email'],
      message: 'An email or phone is required to enable app access',
    });
  }
  if (!val.password || val.password.trim() === '') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['password'],
      message: 'A password is required to enable app access',
    });
  }
});

/** Partial (edit) form — no app-access provisioning cross-field rules; an omitted status stays unchanged. */
export const userUpdateSchema = partialUpdate(userBaseSchema);

export const expenseSchema = z.object({
  categoryId: z.string().guid('Invalid category ID'),
  amount: z.number().positive('Expense amount must be positive'),
  description: z.string().max(255).optional().nullable(),
  parentExpenseId: z.string().guid().optional().nullable(),
  adjustmentReason: z.string().optional().nullable(),
  status: z.enum(['ACTIVE', 'ADJUSTMENT', 'VOIDED']).default('ACTIVE'),
});

export const shiftSchema = z.object({
  shiftTemplateId: z.string().guid('Invalid shift template ID'),
});

export const shiftOpenSchema = z.object({
  stationId: z.string().guid('Invalid station ID'),
  shiftTemplateId: z.string().guid('Invalid shift template ID'),
  // The Shift's opening cash is the sum of these Opening Floats (ADR 0005).
  staffAssignments: z
    .array(
      z.object({
        userId: z.string().guid('Invalid user ID'),
        duId: z.string().guid('Invalid dispenser unit ID'),
        openingFloat: z.number().nonnegative('Opening float must be non-negative').default(0),
      }),
    )
    .optional(),
  initialReadings: z
    .array(
      z.object({
        nozzleId: z.string().guid('Invalid nozzle ID'),
        openingReading: z.number().nonnegative('Opening reading must be non-negative'),
      }),
    )
    .optional(),
});

export const INDIAN_CASH_DENOMINATIONS = [500, 200, 100, 50, 20, 10, 5, 2, 1] as const;

export function cashDenominationTotal(count: Record<string, number>): number {
  return Object.entries(count).reduce(
    (total, [denomination, quantity]) =>
      total +
      (INDIAN_CASH_DENOMINATIONS.includes(
        Number(denomination) as (typeof INDIAN_CASH_DENOMINATIONS)[number],
      )
        ? Number(denomination) * quantity
        : 0),
    0,
  );
}

export const denominationCountSchema = z
  .record(z.string(), z.number().int().nonnegative())
  .refine(
    (count) =>
      Object.keys(count).every((key) =>
        INDIAN_CASH_DENOMINATIONS.includes(
          Number(key) as (typeof INDIAN_CASH_DENOMINATIONS)[number],
        ),
      ),
    'Denomination count contains an unsupported Indian cash denomination',
  );

export const shiftCloseSchema = z
  .object({
    closingCash: z.number().nonnegative('Closing cash must be non-negative'),
    denominationCount: denominationCountSchema.nullable().optional(),
    nozzleReadings: z.array(
      z.object({
        nozzleId: z.string().guid('Invalid nozzle ID'),
        closingReading: z.number().nonnegative('Closing reading must be non-negative'),
      }),
    ),
  })
  .strict();

export const nozzleReadingSchema = z
  .object({
    nozzleId: z.string().guid('Invalid nozzle ID'),
    openingReading: z.number().nonnegative('Opening reading must be non-negative'),
    closingReading: z.number().nonnegative('Closing reading must be non-negative'),
  })
  .refine((data) => data.closingReading >= data.openingReading, {
    message: 'Closing reading must be greater than or equal to opening reading',
    path: ['closingReading'],
  });

export const syncEventSchema = z.object({
  eventId: z.string().guid(),
  eventType: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  payload: z.record(z.string(), z.any()),
  status: z.enum(['PENDING', 'PROCESSING', 'SYNCED', 'FAILED']).default('PENDING'),
  retryCount: z.number().int().nonnegative().default(0),
});

export const shiftExpenseSchema = z.object({
  shiftId: z.string().guid('Invalid shift ID'),
  categoryId: z.string().guid('Invalid category ID'),
  amount: z.number().positive('Expense amount must be positive'),
  description: z.string().max(255).optional().nullable(),
});

export const shiftCollectionSchema = z.object({
  shiftId: z.string().guid('Invalid shift ID'),
  customerId: z.string().guid('Invalid customer ID').optional().nullable(),
  vehicleId: z.string().guid('Invalid vehicle ID').optional().nullable(),
  productId: z.string().guid('Invalid product ID').optional().nullable(),
  quantity: z.number().positive('Quantity must be positive').optional().nullable(),
  unitPrice: z.number().nonnegative('Unit price must be non-negative').optional().nullable(),
  amount: z.number().positive('Amount must be positive'),
  paymentMethod: z.enum(['Cash', 'Card', 'UPI', 'Credit']),
  notes: z.string().max(500).optional().nullable(),
});

/** A numeric(12,2) money column's largest value (`credit_limit`, `collections.amount`). */
const NUMERIC_12_2_MAX = 9_999_999_999.99;

export const hasAtMostTwoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) <= 1e-6;

/** `customers.credit_limit` is numeric(12,2): the largest amount it can hold. */
export const CREDIT_LIMIT_MAX = NUMERIC_12_2_MAX;

/**
 * A Customer's credit limit: 0 or more, at most 2 decimal places, within the
 * column's range. The one rule for the Customer form, the mobile limit sheet and
 * the server's create/update use-cases, so none of them can accept what another
 * refuses. `null` / absent mean "no limit".
 */
export const creditLimitSchema = z
  .number()
  .nonnegative('Enter 0 or more.')
  .max(CREDIT_LIMIT_MAX, 'That is more than a limit can hold.')
  .refine(hasAtMostTwoDecimals, 'Use at most 2 decimal places.')
  .optional()
  .nullable();

/** Nullable whole-number payment terms, in calendar days. */
export const creditDaysSchema = z
  .number()
  .int('Credit days must be a whole number.')
  .nonnegative('Enter 0 or more days.')
  .max(3650, 'Credit days must be 3650 or less.')
  .optional()
  .nullable();

export const customerCreateSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  phone: z.string().max(50).optional().nullable(),
  customerType: z.enum(['Regular', 'Credit', 'Fleet']).default('Regular'),
  creditLimit: creditLimitSchema,
  creditDays: creditDaysSchema,
  fleetCode: z.string().max(100).optional().nullable(),
  isPrepaid: z.boolean().default(false),
  settlementCycle: z.enum(['OPEN', 'EOD']).default('OPEN'),
  isActive: z.boolean().default(true),
  metadata: z
    .object({
      gstin: z.string().max(15).optional().nullable(),
      stateCode: z.string().max(2).optional().nullable(),
      pan: z.string().max(10).optional().nullable(),
      tradeName: z.string().max(255).optional().nullable(),
      billingAddress: z.string().max(500).optional().nullable(),
    })
    .optional()
    .nullable(),
});

export const customerTopupSchema = z.object({
  amount: z.number().positive('Top-up amount must be positive'),
  paymentMethod: z.enum(['Cash', 'Card', 'UPI', 'BankTransfer']),
  notes: z.string().max(500).optional().nullable(),
});

export const customerVehicleCreateSchema = z.object({
  registrationNumber: z.string().min(3, 'Registration number is required').max(50),
  vehicleType: z.string().min(2, 'Vehicle type is required').max(50),
  defaultProductId: z.string().guid('Invalid product ID').optional().nullable(),
  isActive: z.boolean().default(true),
});

export const supplierCreateSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  phone: z.string().max(50).optional().nullable(),
  creditDays: creditDaysSchema,
  isActive: z.boolean().default(true),
  metadata: z
    .object({
      gstin: z.string().max(15).optional().nullable(),
      stateCode: z.string().max(2).optional().nullable(),
      pan: z.string().max(10).optional().nullable(),
      tradeName: z.string().max(255).optional().nullable(),
      billingAddress: z.string().max(500).optional().nullable(),
    })
    .optional()
    .nullable(),
});

const isoDateTimeWithSeconds = z.iso.datetime();
const isoDateTimeToTheMinute = z.iso.datetime({ precision: -1 });

/** Zod 3's `.datetime()`: a UTC (`Z`) timestamp, seconds optional — Zod 4 requires them (#722). */
const utcDateTimeSchema = z
  .string()
  .refine(
    (v) =>
      isoDateTimeWithSeconds.safeParse(v).success || isoDateTimeToTheMinute.safeParse(v).success,
    'Invalid datetime',
  );

export const fuelPriceSchema = z.object({
  stationId: z.string().guid('Invalid station ID'),
  productId: z.string().guid('Invalid product ID'),
  price: z.number().positive('Price must be positive'),
  effectiveFrom: utcDateTimeSchema.optional().nullable(),
});

export const operatingDayScheduleSchema = z.object({
  day: weekdaySchema,
  isOpen: z.boolean(),
  openTime: timeStringSchema,
  closeTime: timeStringSchema,
});

export const weeklyOperatingScheduleSchema = z
  .object({
    isTwentyFourSeven: z.boolean(),
    days: z
      .array(operatingDayScheduleSchema)
      .length(7, 'Operating schedule must include all 7 days'),
  })
  .superRefine((data, ctx) => {
    const uniqueDays = new Set(data.days.map((day) => day.day));
    if (uniqueDays.size !== data.days.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Operating schedule contains duplicate weekdays',
        path: ['days'],
      });
    }

    if (!data.isTwentyFourSeven && !data.days.some((day) => day.isOpen)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'At least one business day must be open',
        path: ['days'],
      });
    }
  });

export const onboardingProductDraftSchema = z.object({
  draftId: z.string().min(1, 'Missing product draft ID'),
  name: z.string().min(1, 'Product name is required').max(255),
  code: z.string().min(1, 'Product code is required').max(100),
  productType: z.literal('FUEL'),
  stockTracked: z.boolean().default(true),
  isTaxable: z.boolean().default(false),
  unit: z.string().min(1, 'Unit is required').max(50),
  taxConfig: z.object({
    gst_rate: z.number().min(0).max(100).optional().nullable(),
    hsn_code: z.string().max(50).optional().nullable(),
  }),
  isActive: z.boolean().default(true),
  currentPrice: z.number().positive('Fuel rate must be positive'),
});

export const onboardingTankDraftSchema = z.object({
  draftId: z.string().min(1, 'Missing tank draft ID'),
  name: z.string().min(1, 'Tank name is required').max(100),
  productDraftId: z.string().min(1, 'Fuel product is required'),
  capacity: z.number().positive('Tank capacity must be positive'),
  openingQuantity: z.number().nonnegative('Opening quantity must be non-negative'),
  openingCostRate: z.number().nonnegative('Opening cost rate must be non-negative').optional(),
});

export const onboardingDispenserDraftSchema = z.object({
  draftId: z.string().min(1, 'Missing dispenser draft ID'),
  name: z.string().min(1, 'Dispenser name is required').max(100),
  code: z.string().min(1, 'Dispenser code is required').max(50),
  status: z.enum(['ACTIVE', 'MAINTENANCE', 'INACTIVE']).default('ACTIVE'),
});

export const onboardingNozzleDraftSchema = z.object({
  draftId: z.string().min(1, 'Missing nozzle draft ID'),
  dispenserDraftId: z.string().min(1, 'Dispenser mapping is required'),
  tankDraftId: z.string().min(1, 'Tank mapping is required'),
  productDraftId: z.string().min(1, 'Fuel mapping is required'),
  name: z.string().min(1, 'Nozzle name is required').max(100),
  openingReading: z.number().nonnegative('Opening reading must be non-negative'),
});

export const onboardingShiftTemplateDraftSchema = z.object({
  draftId: z.string().min(1, 'Missing shift template draft ID'),
  name: z.string().min(1, 'Shift template name is required').max(100),
  startTime: timeStringSchema,
  endTime: timeStringSchema,
  isActive: z.boolean().default(true),
});

export const shiftTemplateFormSchema = z.object({
  name: z.string().trim().min(1, 'Shift name is required').max(100),
  startTime: timeStringSchema,
  endTime: timeStringSchema,
  isActive: z.boolean(),
});

export type ShiftTemplateFormValues = z.infer<typeof shiftTemplateFormSchema>;

/** Partial (edit) payload — omitted fields keep their stored values. */
export const updateShiftTemplateSchema = partialUpdate(shiftTemplateFormSchema);

export type UpdateShiftTemplateInput = z.infer<typeof updateShiftTemplateSchema>;

export const onboardingPaymentTerminalDraftSchema = z.object({
  draftId: z.string().min(1, 'Missing payment terminal draft ID'),
  label: z.string().min(1, 'Terminal label is required').max(100),
  provider: z.string().max(100).optional().default(''),
  terminalCode: z.string().max(100).optional().default(''),
  supportsCard: z.boolean().default(true),
  supportsUpi: z.boolean().default(true),
});

export const onboardingDraftSchema = z.object({
  station: z.object({
    name: z.string().min(2, 'Station name must be at least 2 characters'),
    code: z.string().min(2, 'Station code must be at least 2 characters').max(50).toUpperCase(),
    address: z.string().max(500).optional().nullable(),
    phone: z.string().max(50).optional().nullable(),
    shiftGraceMinutes: z.number().int().min(0).max(180),
    timezone: z.string().min(1, 'Timezone is required'),
  }),
  businessRules: z.object({
    businessDayStartsAt: timeStringSchema,
    operatingSchedule: weeklyOperatingScheduleSchema,
  }),
  products: z.array(onboardingProductDraftSchema),
  tanks: z.array(onboardingTankDraftSchema),
  dispensers: z.array(onboardingDispenserDraftSchema),
  nozzles: z.array(onboardingNozzleDraftSchema),
  shiftTemplates: z.array(onboardingShiftTemplateDraftSchema),
  // Payment terminals are optional; a station may operate cash-only at launch.
  paymentTerminals: z.array(onboardingPaymentTerminalDraftSchema).optional().default([]),
});

export const finalizeOnboardingSchema = z.object({
  draft: onboardingDraftSchema,
});

const handoverAmountSchema = z.number().finite().nonnegative();

const expenseFields = {
  categoryId: z.string().guid(),
  note: z.string().trim().max(255).optional(),
};
export const handoverExpenseSchema = z
  .discriminatedUnion('mode', [
    z.strictObject({
      ...expenseFields,
      mode: z.literal('CASH_DRAWER'),
      amount: z.number().positive().multipleOf(0.01).lt(1e10),
    }),
    z.strictObject({
      ...expenseFields,
      mode: z.literal('STOCK_OWN_USE'),
      productId: z.string().guid().optional(),
      nozzleId: z.string().guid().optional(),
      quantity: z.number().positive().multipleOf(0.001).lt(1e9),
      vehicleNumber: z.string().trim().max(40).optional(),
    }),
  ])
  .refine(
    (e) => e.mode === 'CASH_DRAWER' || !!(e.productId || e.nozzleId),
    'Choose a product or nozzle',
  );
export type HandoverExpenseInput = z.infer<typeof handoverExpenseSchema>;
export interface HandoverExpense {
  id: string;
  mode: HandoverExpenseInput['mode'];
  categoryId: string;
  amount: number;
  note: string | null;
  productId: string | null;
  nozzleId: string | null;
  quantity: number | null;
  unitPrice: number | null;
  vehicleNumber: string | null;
  postedExpenseId: string | null;
}

export const attendantHandoverSchema = z
  .object({
    shiftId: z.string().guid('Invalid shift ID'),
    userId: z.string().guid('Invalid user ID').optional(),
    duId: z.string().guid('Invalid DU ID'),
    cashHandedOver: handoverAmountSchema,
    /** Note and coin counts behind the handed-over cash. */
    denominationCount: denominationCountSchema.nullable().optional(),
    /** Cash taken from this Drawer mid-shift (ADR 0005). */
    cashDrops: handoverAmountSchema.optional(),
    expenses: z.array(handoverExpenseSchema).optional(),
    cardHandedOver: handoverAmountSchema.optional(),
    upiHandedOver: handoverAmountSchema.optional(),
    nozzleReadings: z
      .array(
        z.object({
          nozzleId: z.string().guid('Invalid nozzle ID'),
          closingReading: handoverAmountSchema,
          testingVolume: handoverAmountSchema.optional(),
        }),
      )
      .min(1),
    terminalEntries: z
      .array(
        z.object({
          terminalId: z.string().guid('Invalid payment terminal ID'),
          duId: z.string().guid('Invalid DU ID').nullish(),
          cardAmount: handoverAmountSchema,
          upiAmount: handoverAmountSchema,
          batchRef: z.string().max(100).nullish(),
        }),
      )
      .optional(),
  })
  .strict();

export type AttendantHandoverInput = z.infer<typeof attendantHandoverSchema>;

export const supplierPaymentSchema = z.object({
  shiftId: z.string().guid('Invalid shift ID'),
  supplierId: z.string().guid('Invalid supplier ID'),
  amount: z.number().positive('Payment amount must be positive'),
  notes: z.string().max(500).optional().nullable(),
  accountId: z.string().optional().nullable(),
});

// ---------------------------------------------------------------------------
// UI entry-form schemas
//
// These back the transaction quick-entry forms (Expense / Collection / Purchase
// / Merchandise sale) which are driven by react-hook-form + zodResolver. They
// are string-friendly (number fields use z.coerce.number so raw <input> string
// values validate and coerce in one pass) and intentionally looser than the
// service-layer schemas above: `targetShiftId` is optional because some entry
// points (e.g. the standalone Expenses page) post to a business day with no
// drawer shift.
// ---------------------------------------------------------------------------

const entryDateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the entry date');

/** Expense / other income — an Office Record (ADR 0005): entry date + funding account. */
export const expenseEntryFormSchema = z.object({
  entryDate: entryDateField,
  categoryId: z.string().min(1, 'Category is required'),
  amount: z.coerce
    .number(invalidTypeError('Amount is required'))
    .positive('Amount must be positive'),
  description: z.string().max(255).optional().default(''),
  /** The money account it is paid from / received into. */
  fundingAccountId: z.string().min(1, 'Choose the account'),
});
export type ExpenseEntryFormValues = z.infer<typeof expenseEntryFormSchema>;

/** `collections.amount` / `supplier_transactions.amount` are numeric(12,2): the largest payment they hold. */
export const OFFICE_PAYMENT_AMOUNT_MAX = NUMERIC_12_2_MAX;

/**
 * The amount of an Office payment (a Collection or a Supplier Payment): above 0,
 * within the column's range and at most 2 decimal places.
 */
const officePaymentAmountField = z.coerce
  .number(invalidTypeError('Amount is required'))
  .positive('Amount must be positive')
  .max(OFFICE_PAYMENT_AMOUNT_MAX, 'That is more than a payment can hold.')
  .refine(hasAtMostTwoDecimals, 'Use at most 2 decimal places.');

/**
 * Customer collection — an Office Record (ADR 0005). The one form rule for the
 * desktop quick entry and the mobile Record payment sheet: an amount above 0,
 * within the column's range and at most 2 decimal places.
 */
export const collectionEntryFormSchema = z
  .object({
    entryDate: entryDateField,
    customerId: z.string().optional().default(''),
    amount: officePaymentAmountField,
    paymentMethod: z.enum(['Cash', 'Card', 'UPI', 'BankTransfer']).default('Cash'),
    notes: z.string().max(500).optional().default(''),
    /** Account the money lands in. Not needed when a terminal is chosen. */
    fundingAccountId: z.string().optional().default(''),
    /** Card/UPI terminal; the server posts to its clearing account. */
    terminalId: z.string().optional().default(''),
  })
  .superRefine((data, ctx) => {
    const usesTerminal =
      !!data.terminalId && (data.paymentMethod === 'Card' || data.paymentMethod === 'UPI');
    if (!usesTerminal && !data.fundingAccountId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fundingAccountId'],
        message: 'Choose the account',
      });
    }
  });
export type CollectionEntryFormValues = z.infer<typeof collectionEntryFormSchema>;

/**
 * Supplier payment — an Office Record (ADR 0005): the Entry Date and the
 * Funding Account it is paid from, never a Shift. The mobile Record payment
 * sheet checks its fields with this; the amount rule is the Collection's.
 */
export const supplierPaymentEntryFormSchema = z.object({
  entryDate: entryDateField,
  supplierId: z.string().optional().default(''),
  amount: officePaymentAmountField,
  notes: z.string().max(500).optional().default(''),
  /** The money account it is paid from. */
  fundingAccountId: z.string().min(1, 'Choose the account'),
});
export type SupplierPaymentEntryFormValues = z.infer<typeof supplierPaymentEntryFormSchema>;

export const purchaseLineFormSchema = z.object({
  productId: z.string().min(1, 'Product is required'),
  quantity: z.coerce
    .number(invalidTypeError('Quantity is required'))
    .positive('Quantity must be positive'),
  unitPrice: z.coerce
    .number(invalidTypeError('Rate is required'))
    .positive('Rate must be positive'),
  // Fuel invoice lines may capture the supplier's density at 15 °C.
  invoiceDensity: z.union([z.literal(''), z.coerce.number().positive().max(99999.99)]).optional(),
  // Legacy product clients may still send this, but fuel no longer allocates stock.
  tankAllocations: z
    .array(z.object({ tankId: z.string(), quantity: z.coerce.number().nonnegative() }))
    .optional(),
});
export type PurchaseLineFormValues = z.infer<typeof purchaseLineFormSchema>;

// Purchase date is the Entry Date for fuel and the Business Date for products.
export const purchaseEntryFormSchema = z.object({
  transactionDate: z.string().optional().default(''),
  supplierId: z.string().min(1, 'Supplier is required'),
  invoiceNumber: z.string().max(100).optional().default(''),
  notes: z.string().max(500).optional().default(''),
  lines: z.array(purchaseLineFormSchema).min(1, 'Add at least one line item'),
});
export type PurchaseEntryFormValues = z.infer<typeof purchaseEntryFormSchema>;

export const MIXED_PURCHASE_MESSAGE = 'Record fuel and products as separate purchases';

/**
 * One invoice is either all fuel (a Fuel Purchase, an Office Record) or all
 * products (a Product Purchase, a forecourt stock event) — never both. Returns
 * the message when the lines mix the two, else null. The single rule behind the
 * form refinement and the submit handlers.
 */
export function mixedPurchaseError(
  lines: ReadonlyArray<{ productId: string }>,
  isFuelProduct: (productId: string) => boolean,
): string | null {
  const fuel = lines.filter((l) => isFuelProduct(l.productId)).length;
  return fuel > 0 && fuel !== lines.length ? MIXED_PURCHASE_MESSAGE : null;
}

/** `purchaseEntryFormSchema` plus the fuel/product mix rule (needs the catalogue). */
export const purchaseEntryFormSchemaFor = (isFuelProduct: (productId: string) => boolean) =>
  purchaseEntryFormSchema.superRefine((data, ctx) => {
    const message = mixedPurchaseError(data.lines, isFuelProduct);
    if (message) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lines'], message });
  });

/**
 * "Also record a supplier payment now" on a purchase: a separate Supplier
 * payment (an Office Record) with its own Entry Date and Funding Account.
 * Checked only when ticked.
 */
export const purchasePayNowFormSchema = z.object({
  enabled: z.boolean().default(false),
  fundingAccountId: z.string().optional().default(''),
  amount: z.union([z.string(), z.number()]).optional().default(''),
  /** The payment's Entry Date: the station's calendar date, never after today. */
  entryDate: z.string().optional().default(''),
});
export type PurchasePayNowFormValues = z.infer<typeof purchasePayNowFormSchema>;

/**
 * The desktop purchase form: the invoice, what was bought, and the optional
 * pay-now Supplier payment. `today` is the station's Entry Date, the latest a
 * payment can be dated.
 */
export const purchaseWithPayNowFormSchemaFor = (
  isFuelProduct: (productId: string) => boolean,
  today: string,
) =>
  purchaseEntryFormSchema
    .extend({
      purchaseType: z.enum(['FUEL', 'PRODUCTS']).default('FUEL'),
      payment: purchasePayNowFormSchema.prefault({}),
    })
    .superRefine((data, ctx) => {
      const message = mixedPurchaseError(data.lines, isFuelProduct);
      if (message) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lines'], message });
      const pay = data.payment;
      if (!pay.enabled) return;
      if (!pay.fundingAccountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['payment', 'fundingAccountId'],
          message: 'Choose the account',
        });
      }
      const amount = officePaymentAmountField.safeParse(pay.amount === '' ? undefined : pay.amount);
      if (!amount.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['payment', 'amount'],
          message: amount.error.issues[0]?.message ?? 'Amount is required',
        });
      }
      if (!entryDateField.safeParse(pay.entryDate).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['payment', 'entryDate'],
          message: 'Choose the payment date',
        });
      } else if (today && pay.entryDate > today) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['payment', 'entryDate'],
          message: 'A payment cannot be dated after today',
        });
      }
    });
export type PurchaseWithPayNowFormValues = z.infer<
  ReturnType<typeof purchaseWithPayNowFormSchemaFor>
>;

export const merchandiseSaleLineFormSchema = z.object({
  productId: z.string().min(1, 'Product is required'),
  quantity: z.coerce
    .number(invalidTypeError('Quantity is required'))
    .positive('Quantity must be positive'),
  unitPrice: z.coerce
    .number(invalidTypeError('Unit price is required'))
    .nonnegative('Unit price must be non-negative'),
});
export type MerchandiseSaleLineFormValues = z.infer<typeof merchandiseSaleLineFormSchema>;

export const merchandiseSaleEntryFormSchema = z
  .object({
    targetShiftId: z.string().optional().default(''),
    paymentMethod: z.enum(['Cash', 'Card', 'UPI', 'Credit']).default('Cash'),
    customerId: z.string().optional().default(''),
    attendantId: z.string().optional().default(''),
    notes: z.string().max(500).optional().default(''),
    lines: z.array(merchandiseSaleLineFormSchema).min(1, 'Add at least one product'),
    // Ad-hoc walk-in buyer bill-to (used only when no saved customer is selected).
    buyerName: z.string().max(255).optional().default(''),
    buyerPhone: z.string().max(50).optional().default(''),
    buyerGstin: z.string().max(20).optional().default(''),
    buyerStateCode: z.string().max(2).optional().default(''),
    /** When true (and a buyer name is given), save/dedup the buyer into the registry. */
    saveAsCustomer: z.boolean().optional().default(false),
  })
  .refine((data) => data.paymentMethod !== 'Credit' || !!data.customerId, {
    message: 'A customer account is required for credit sales',
    path: ['customerId'],
  });
export type MerchandiseSaleEntryFormValues = z.infer<typeof merchandiseSaleEntryFormSchema>;

/**
 * An Indian mobile number (#300), normalized to `+91XXXXXXXXXX`. Accepts
 * spaces/dashes and a leading +91, 91 or 0; rejects anything else.
 */
export const indianMobileSchema = z.string().transform((v, ctx) => {
  const n = normalizeIndianMobile(v);
  if (!n) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: INDIAN_MOBILE_MESSAGE });
    return z.NEVER;
  }
  return n;
});

/** Optional phone: blank/absent → null; otherwise a valid Indian mobile. */
export const optionalIndianMobileSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  indianMobileSchema.nullish().transform((v) => v ?? null),
);

// --- app access for an existing member (#462) --------------------------------

export type AppAccessIdentity = 'Phone' | 'Email';

/**
 * The body of `POST /setup/users/:id/app-access`: exactly one of `email` /
 * `phone`, plus the password. One rule for the API use-case and both clients.
 */
export const appAccessBodySchema = z
  .object({
    email: z.string().trim().email('Invalid email address').nullish().or(z.literal('')),
    phone: optionalIndianMobileSchema,
    password: loginPasswordSchema,
  })
  .superRefine((val, ctx) => {
    const identities = [val.email, val.phone].filter((v) => !!v && v.trim() !== '').length;
    if (identities !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Give exactly one of email or phone for app access',
      });
    }
  });

/** A request `appAccessBodySchema` accepts: one identity, never both. */
export type AppAccessRequest =
  | { email: string; phone?: undefined; password: string }
  | { phone: string; email?: undefined; password: string };

/** What the give-app-access form holds: the picked identity, both fields as typed, the password. */
export interface AppAccessFormValues {
  identity: AppAccessIdentity;
  email: string;
  phone: string;
  password: string;
}

/**
 * The request for a form: only the picked identity (the other field is never
 * sent), a phone in its one stored spelling, an email lower-cased. Text that
 * does not normalize is kept as typed so `appAccessBodySchema` names it.
 */
export function appAccessRequest(values: AppAccessFormValues): AppAccessRequest {
  if (values.identity === 'Phone') {
    return {
      phone: normalizeIndianMobile(values.phone) ?? values.phone.trim(),
      password: values.password,
    };
  }
  return { email: values.email.trim().toLowerCase(), password: values.password };
}

/** The give-app-access form's resolver schema: the body rules, reported on the form's fields. */
export const appAccessFormSchema = z
  .object({
    identity: z.enum(['Phone', 'Email']),
    email: z.string(),
    phone: z.string(),
    password: z.string(),
  })
  .superRefine((values, ctx) => {
    const field = values.identity === 'Phone' ? 'phone' : 'email';
    const add = (path: string, message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    const blank = values[field].trim() === '';
    if (blank) {
      add(
        field,
        field === 'phone'
          ? 'A phone number is required for phone login.'
          : 'An email address is required for email login.',
      );
    }
    const parsed = appAccessBodySchema.safeParse(appAccessRequest(values));
    if (parsed.success) return;
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (key === 'password') add('password', issue.message);
      else if (key === field && !blank) add(field, issue.message);
    }
  });
