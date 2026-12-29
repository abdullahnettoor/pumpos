import { shiftDisplayLabel, type OpenShiftIdentity } from '@pump/shared';

export function formatOpenShiftOptionLabel(shift: OpenShiftIdentity): string {
  const label = shiftDisplayLabel({ ...shift, shiftId: shift.id });
  return shift.duCodes?.length ? `${label} · ${shift.duCodes.join(', ')}` : label;
}
