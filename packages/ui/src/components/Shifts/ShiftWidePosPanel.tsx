import React from 'react';
import type { BusyShiftResources } from '@pump/shared';
import { Button, Chip, Panel, ToggleChip } from '../../pump-ds/index.js';
import { InfoTip } from '../primitives/InfoTip.js';

export interface ShiftWideTerminalOption {
  id: string;
  label: string;
  supportsCard?: boolean | null;
  supportsUpi?: boolean | null;
}

/** "POS A (Card + UPI)" — the rails matter when deciding which pump it belongs to. */
export function terminalLabel(
  term: Pick<ShiftWideTerminalOption, 'label' | 'supportsCard' | 'supportsUpi'>,
): string {
  const rails = [term.supportsCard ? 'Card' : null, term.supportsUpi ? 'UPI' : null]
    .filter(Boolean)
    .join(' + ');
  return `${term.label}${rails ? ` (${rails})` : ''}`;
}

/** Group terminals locked by other open shifts so the UI shows one summary per shift instead of N disabled rows. */
export function summarizeBusyTerminals(
  terminals: readonly { id: string }[],
  busyResources?: BusyShiftResources,
  excludeShiftId?: string,
): Array<{ shiftLabel: string; count: number }> {
  if (!busyResources) return [];
  const counts = new Map<string, number>();
  for (const term of terminals) {
    const owner = busyResources.terminalIds[term.id];
    if (!owner || (excludeShiftId && owner.shiftId === excludeShiftId)) continue;
    counts.set(owner.shiftLabel, (counts.get(owner.shiftLabel) ?? 0) + 1);
  }
  return [...counts].map(([shiftLabel, count]) => ({ shiftLabel, count }));
}

export interface ShiftWidePosPanelProps {
  terminals: ShiftWideTerminalOption[];
  terminalAssignments: Array<{ terminalId: string; duId: string }>;
  busyResources?: BusyShiftResources;
  onToggleTerminal?: (terminalId: string, included: boolean) => void;
  onToggleAllSharedTerminals?: (terminalIds: string[], included: boolean) => void;
}

/**
 * Shift-wide POS picker on the Open Shift form: defaults off, renders compact
 * multi-select toggle pills (`ToggleChip`) for available terminals with a bulk
 * header action, and summarizes terminals locked by other open shifts.
 */
export const ShiftWidePosPanel: React.FC<ShiftWidePosPanelProps> = ({
  terminals,
  terminalAssignments,
  busyResources,
  onToggleTerminal,
  onToggleAllSharedTerminals,
}) => {
  if (terminals.length === 0) return null;

  const selectableShared = terminals.filter((term) => !busyResources?.terminalIds[term.id]);
  const busyGroups = summarizeBusyTerminals(terminals, busyResources);
  const selectedSharedCount = selectableShared.filter((term) =>
    terminalAssignments.some((t) => t.terminalId === term.id),
  ).length;
  const allSharedSelected =
    selectableShared.length > 0 && selectedSharedCount === selectableShared.length;

  const handleBulkShared = () => {
    const ids = selectableShared.map((t) => t.id);
    if (onToggleAllSharedTerminals) {
      onToggleAllSharedTerminals(ids, !allSharedSelected);
    } else if (onToggleTerminal) {
      for (const id of ids) onToggleTerminal(id, !allSharedSelected);
    }
  };

  return (
    <Panel
      title="Shift-wide POS"
      titleAddon={
        <InfoTip label="About shift-wide POS" placement="bottom">
          Not tied to a pump. Select any shared terminals this shift will use — any attendant can
          declare them at handover. Attach a POS to a dispenser above if only that pump uses it.
        </InfoTip>
      }
      action={
        selectableShared.length > 1 && onToggleTerminal ? (
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-ink-muted tabular-nums">
              {selectedSharedCount} of {selectableShared.length} selected
            </span>
            <Button type="button" variant="secondary" size="xs" onClick={handleBulkShared}>
              {allSharedSelected ? 'Deselect all' : 'Select all'}
            </Button>
          </div>
        ) : undefined
      }
      role="group"
      aria-label="Shift-wide POS"
    >
      <div className="flex flex-col gap-2">
        {selectableShared.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {selectableShared.map((term) => {
              const included = terminalAssignments.some((t) => t.terminalId === term.id);
              if (onToggleTerminal) {
                return (
                  <ToggleChip
                    key={term.id}
                    pressed={included}
                    onClick={() => onToggleTerminal(term.id, !included)}
                  >
                    {terminalLabel(term)}
                  </ToggleChip>
                );
              }
              return (
                <Chip key={term.id} size="sm" tone="neutral" variant="soft">
                  {terminalLabel(term)}
                </Chip>
              );
            })}
          </div>
        )}
        {busyGroups.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink-muted">
            <span>
              {selectableShared.length === 0
                ? 'All POS terminals are in use'
                : 'In use by another shift'}
            </span>
            {busyGroups.map((g) => (
              <Chip key={g.shiftLabel} size="sm" tone="neutral" variant="soft">
                {g.count} POS · Shift {g.shiftLabel}
              </Chip>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
};
