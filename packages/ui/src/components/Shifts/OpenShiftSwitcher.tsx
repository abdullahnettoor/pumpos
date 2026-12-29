import { shiftDisplayLabel, type OpenShiftIdentity } from '@pump/shared';
import { Button } from '../../pump-ds/index.js';

export function OpenShiftSwitcher({
  shifts,
  selectedId,
  idleDispenserLabels,
  onSelect,
  onOpen,
}: {
  shifts: OpenShiftIdentity[];
  selectedId: string | null;
  idleDispenserLabels: string[];
  onSelect: (id: string) => void;
  onOpen?: () => void;
}) {
  const canOpenIdle = idleDispenserLabels.length > 0 && !!onOpen;
  if (shifts.length === 0 || (shifts.length === 1 && !canOpenIdle)) return null;

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {shifts.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Open shifts">
          {shifts.map((shift) => (
            <Button
              key={shift.id}
              variant={shift.id === selectedId ? 'secondary' : 'ghost'}
              size="sm"
              aria-pressed={shift.id === selectedId}
              onClick={() => onSelect(shift.id)}
            >
              {shiftDisplayLabel({ ...shift, shiftId: shift.id })}
              {shift.duCodes?.length ? ` · ${shift.duCodes.join(', ')}` : ''}
            </Button>
          ))}
        </div>
      )}
      {canOpenIdle && (
        <Button variant="secondary" size="sm" onClick={onOpen}>
          {idleDispenserLabels.join(', ')} idle — Open shift
        </Button>
      )}
    </div>
  );
}
