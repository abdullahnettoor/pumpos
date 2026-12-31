import { z } from 'zod';
import { isUuid } from '../utils/identifiers.js';

export const VEHICLE_IMPORT_MAX_ROWS = 2000;

export const vehicleImportRowSchema = z.object({
  rowNumber: z.number().int().positive().optional(),
  customerId: z.string().trim().refine(isUuid, 'Invalid customer ID'),
  registrationNumber: z.string().trim().min(1, 'Registration number is required'),
  vehicleType: z.string().trim().min(1, 'Vehicle type is required'),
  defaultProductId: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().refine(isUuid, 'Invalid default fuel product ID').nullish(),
  ),
});

export const vehicleImportRequestSchema = z.object({
  vehicles: z
    .array(z.unknown())
    .min(1, 'No vehicles to import')
    .max(VEHICLE_IMPORT_MAX_ROWS, `Import is limited to ${VEHICLE_IMPORT_MAX_ROWS} rows at a time`),
});

export type VehicleImportRow = z.infer<typeof vehicleImportRowSchema>;

export interface VehicleImportCreated {
  id: string;
  customerId: string;
  registrationNumber: string;
}

export interface VehicleImportFailure {
  rowNumber?: number;
  registrationNumber?: string;
  error: string;
}

export interface VehicleImportResult {
  total: number;
  createdCount: number;
  created: VehicleImportCreated[];
  failed: VehicleImportFailure[];
}
