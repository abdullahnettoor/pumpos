import { z } from 'zod';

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
    (data) => data.staffAssignments !== undefined || data.terminalLinks !== undefined,
    'At least one of staffAssignments or terminalLinks must be provided',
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
