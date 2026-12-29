import { err, ok, validationError, type Result } from '../../../kernel/index.js';
import type { ShiftAssignmentReader } from './ports.js';

/** Check attribution after the write gate locks the Station, Business Day and Shift. */
export async function validateShiftAttribution(
  reader: ShiftAssignmentReader,
  shift: { id: string; organizationId: string; stationId: string },
  { duId, attendantId }: { duId?: string | null; attendantId?: string | null },
  allowCounterSeller = false,
): Promise<Result<void>> {
  if (!duId && !attendantId) return ok(undefined);
  const assignments = await reader.listByShift(shift.organizationId, shift.stationId, shift.id);
  if (duId && !assignments.some((a) => a.duId === duId)) {
    return err(
      validationError('Dispenser is not assigned to this Shift', { duId, shiftId: shift.id }),
    );
  }
  if (attendantId && !assignments.some((a) => a.userId === attendantId)) {
    if (
      !duId &&
      allowCounterSeller &&
      (await reader.isCounterSeller(shift.organizationId, shift.stationId, attendantId))
    ) {
      return ok(undefined);
    }
    return err(
      validationError('Attendant is not assigned to this Shift', {
        attendantId,
        shiftId: shift.id,
      }),
    );
  }
  return ok(undefined);
}
