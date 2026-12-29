import type {
  LockResource,
  OpenShiftLock,
  StaffAssignmentInput,
  TerminalLinkInput,
} from './ports.js';

export function shiftResourceLocks(
  assignments: Pick<StaffAssignmentInput, 'duId' | 'userId'>[],
  links: Pick<TerminalLinkInput, 'terminalId'>[],
): LockResource[] {
  const idsByType = {
    DU: new Set(assignments.map((a) => a.duId)),
    ATTENDANT: new Set(assignments.map((a) => a.userId)),
    TERMINAL: new Set(links.map((l) => l.terminalId)),
  };
  return (['DU', 'ATTENDANT', 'TERMINAL'] as const).flatMap((resourceType) =>
    Array.from(idsByType[resourceType], (resourceId) => ({ resourceType, resourceId })),
  );
}

export function findShiftResourceConflicts(
  resources: LockResource[],
  otherLocks: OpenShiftLock[],
): OpenShiftLock[] {
  return otherLocks.filter((lock) =>
    resources.some(
      (resource) =>
        resource.resourceType === lock.resourceType && resource.resourceId === lock.resourceId,
    ),
  );
}
