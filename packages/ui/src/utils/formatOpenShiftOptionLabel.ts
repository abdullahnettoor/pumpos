import { shiftDisplayLabel, type OpenShiftIdentity } from '@pump/shared';

export function formatOpenShiftOptionLabel(
  shift: OpenShiftIdentity,
  { includeTemplateName = false } = {},
): string {
  const label = shiftDisplayLabel({ ...shift, shiftId: shift.id });
  return [label, includeTemplateName ? shift.templateName : null, shift.duCodes?.join(', ')]
    .filter(Boolean)
    .join(' · ');
}
