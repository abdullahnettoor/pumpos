import { z } from 'zod';

/** Upper bound matching `numeric(15, 3)` on nozzle meter readings. */
export const MAX_METER_READING = 999_999_999_999.999;

/** True when a nozzle meter reading is finite, in range, and has at most 3 decimal places. */
export function hasAtMostThreeDecimals(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-6;
}

export const openingReadingValueSchema = z.coerce
  .number()
  .finite()
  .min(0, 'openingReading must be >= 0')
  .max(MAX_METER_READING, 'openingReading exceeds the supported meter value')
  .refine(hasAtMostThreeDecimals, 'openingReading supports at most 3 decimal places');

/**
 * Request body schema for `PATCH /api/shifts/:id/setup` (#843).
 * Shared across API edge validation, core use-case, and UI API client.
 */
export const updateOpenShiftSetupBodySchema = z
  .object({
    reason: z.string().nullish(),
    staffAssignments: z
      .array(
        z.object({
          duId: z.string().trim().min(1, 'duId is required'),
          userId: z.string().trim().min(1, 'userId is required'),
          openingFloat: z.coerce.number().finite().min(0, 'openingFloat must be >= 0'),
        }),
      )
      .optional(),
    terminalLinks: z
      .array(
        z.object({
          terminalId: z.string().trim().min(1, 'terminalId is required'),
          duId: z.string().trim().min(1).nullish(),
        }),
      )
      .optional(),
    reattributeRecords: z.boolean().optional(),
    /**
     * First-shift opening reading corrections. Only nozzles with no prior
     * CLOSED/LOCKED shift may be edited; later shifts carry forward the prior
     * shift's closing reading automatically.
     */
    openingReadings: z
      .array(
        z.object({
          nozzleId: z.string().trim().min(1, 'nozzleId is required'),
          openingReading: openingReadingValueSchema,
        }),
      )
      .optional(),
  })
  .strict();

export type UpdateOpenShiftSetupBody = z.input<typeof updateOpenShiftSetupBodySchema>;

/**
 * Full command schema for `UpdateOpenShiftSetup` in `@pump/core` (#843).
 */
export const updateOpenShiftSetupCommandSchema = updateOpenShiftSetupBodySchema
  .extend({
    shiftId: z.string().trim().min(1, 'shiftId is required'),
  })
  .refine(
    (data) =>
      data.staffAssignments !== undefined ||
      data.terminalLinks !== undefined ||
      data.openingReadings !== undefined,
    'At least one of staffAssignments, terminalLinks, or openingReadings must be provided',
  );

/**
 * Request body schema for `POST /api/shifts/:id/cancel` (#844).
 * Shared across API edge validation, core use-case, and UI API client.
 */
export const cancelShiftBodySchema = z
  .object({
    reason: z.string().trim().min(1, 'A reason is required to cancel a shift'),
  })
  .strict();

export type CancelShiftBody = z.input<typeof cancelShiftBodySchema>;

/**
 * Full command schema for `CancelShift` in `@pump/core` (#844).
 */
export const cancelShiftCommandSchema = cancelShiftBodySchema.extend({
  shiftId: z.string().trim().min(1, 'shiftId is required'),
});
