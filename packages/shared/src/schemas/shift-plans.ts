import { z } from 'zod';
import { businessDateDiffDays, isValidBusinessDate } from '../utils/business-date.js';

export const MAX_SHIFT_PLAN_RANGE_DAYS = 31;

export const shiftPlanStatusSchema = z.enum(['PLANNED', 'OPENED', 'SKIPPED']);
export type ShiftPlanStatus = z.infer<typeof shiftPlanStatusSchema>;

export const shiftPlanEditableStatusSchema = z.enum(['PLANNED', 'SKIPPED']);
export type ShiftPlanEditableStatus = z.infer<typeof shiftPlanEditableStatusSchema>;

export const shiftPlanAssignmentItemSchema = z
  .object({
    duId: z.string().uuid('duId must be a valid UUID'),
    userId: z.string().uuid('userId must be a valid UUID'),
  })
  .strict();

export type ShiftPlanAssignmentInput = z.infer<typeof shiftPlanAssignmentItemSchema>;

export const shiftPlanTerminalLinkItemSchema = z
  .object({
    terminalId: z.string().uuid('terminalId must be a valid UUID'),
    duId: z.string().uuid('duId must be a valid UUID').nullable(),
  })
  .strict();

export type ShiftPlanTerminalLinkInput = z.infer<typeof shiftPlanTerminalLinkItemSchema>;

const businessDateSchema = z
  .string()
  .refine(isValidBusinessDate, 'Date must be a valid YYYY-MM-DD business date');

export const createShiftPlanBodySchema = z
  .object({
    stationId: z.string().uuid('stationId must be a valid UUID'),
    businessDate: businessDateSchema,
    shiftTemplateId: z.string().uuid('shiftTemplateId must be a valid UUID'),
    assignments: z
      .array(shiftPlanAssignmentItemSchema)
      .min(1, 'At least one dispenser assignment is required'),
    terminalLinks: z.array(shiftPlanTerminalLinkItemSchema).optional().default([]),
    notes: z.string().trim().max(1000, 'Notes must be at most 1000 characters').nullish(),
  })
  .strict();

export type CreateShiftPlanBody = z.input<typeof createShiftPlanBodySchema>;

export const updateShiftPlanBodySchema = z
  .object({
    assignments: z
      .array(shiftPlanAssignmentItemSchema)
      .min(1, 'At least one dispenser assignment is required')
      .optional(),
    terminalLinks: z.array(shiftPlanTerminalLinkItemSchema).optional(),
    notes: z.string().trim().max(1000, 'Notes must be at most 1000 characters').nullish(),
    status: shiftPlanEditableStatusSchema.optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.assignments !== undefined ||
      data.terminalLinks !== undefined ||
      data.notes !== undefined ||
      data.status !== undefined,
    'At least one of assignments, terminalLinks, notes, or status must be provided',
  );

export type UpdateShiftPlanBody = z.input<typeof updateShiftPlanBodySchema>;

export const copyShiftPlansBodySchema = z
  .object({
    stationId: z.string().uuid('stationId must be a valid UUID'),
    mode: z.enum(['day', 'week']),
    sourceStartDate: businessDateSchema,
    targetStartDate: businessDateSchema,
  })
  .strict();

export type CopyShiftPlansBody = z.input<typeof copyShiftPlansBodySchema>;

export const listShiftPlansQuerySchema = z
  .object({
    stationId: z.string().uuid('stationId must be a valid UUID'),
    from: businessDateSchema,
    to: businessDateSchema,
  })
  .refine((q) => q.from <= q.to, {
    message: 'from date must be on or before to date',
    path: ['to'],
  })
  .refine((q) => businessDateDiffDays(q.from, q.to) + 1 <= MAX_SHIFT_PLAN_RANGE_DAYS, {
    message: `Date range cannot exceed ${MAX_SHIFT_PLAN_RANGE_DAYS} days`,
    path: ['to'],
  });

export type ListShiftPlansQuery = z.infer<typeof listShiftPlansQuerySchema>;

export const upNextShiftPlansQuerySchema = z.object({
  stationId: z.string().uuid('stationId must be a valid UUID'),
});

export type UpNextShiftPlansQuery = z.infer<typeof upNextShiftPlansQuerySchema>;
