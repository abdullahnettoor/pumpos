/**
 * The form's assignment state, mapped to what `OpenShift` accepts on the wire.
 *
 * Extracted from the submit handler so the shape is assertable (#223). The
 * DU-centric restructure changed only how the operator *enters* these; the
 * payload is meant to be byte-identical for equivalent choices, and a claim
 * like that belongs in a test rather than a comment.
 */
export interface FormStaffAssignment {
  duId: string;
  /** '' when the dispenser is unassigned. */
  userId: string;
  /** Change money issued to this Drawer at open (ADR 0005); 0 allowed. */
  openingFloat?: number;
}

export interface FormTerminalAssignment {
  terminalId: string;
  /** '' when the terminal is shift-wide rather than on a dispenser. */
  duId: string;
}

export interface OpenShiftAssignmentsPayload {
  staffAssignments: { userId: string; duId: string; openingFloat: number }[];
  terminalLinks: { terminalId: string; duId: string | null }[];
  skippedDuIds?: string[];
}

export function buildOpenShiftAssignments(
  staffAssignments: FormStaffAssignment[],
  terminalAssignments: FormTerminalAssignment[],
  skippedDuIds?: ReadonlySet<string>,
): OpenShiftAssignmentsPayload {
  const skipped = skippedDuIds ? [...skippedDuIds] : [];
  return {
    // An unassigned or skipped dispenser is an absent row, not a row with an
    // empty user: the command's schema requires a non-empty `userId`.
    // The Shift's opening cash is the sum of these floats.
    staffAssignments: staffAssignments
      .filter((a) => a.userId !== '' && !skippedDuIds?.has(a.duId))
      .map((a) => ({ userId: a.userId, duId: a.duId, openingFloat: a.openingFloat ?? 0 })),
    // Every terminal is linked to the shift. `null` is how "shift-wide" is
    // spelled on the wire — the handover reader treats a null link as
    // declarable from any dispenser, so dropping these would hide a shared
    // POS from every attendant.
    terminalLinks: terminalAssignments.map((t) => ({
      terminalId: t.terminalId,
      duId: t.duId || null,
    })),
    ...(skipped.length > 0 ? { skippedDuIds: skipped } : {}),
  };
}

/**
 * Clear a dispenser's attendant/float and detach its POS terminals when it is
 * toggled "Off this shift" (#848). Detached terminals are removed rather than
 * promoted to shift-wide so they stay off by default unless explicitly opted in.
 */
export function clearDuFromSetup<
  TAssign extends { duId: string; userId: string; openingFloat: number },
  TTerm extends { terminalId: string; duId: string },
>(
  duId: string,
  assignments: readonly TAssign[],
  terminalLinks: readonly TTerm[],
): { assignments: TAssign[]; terminalLinks: TTerm[] } {
  return {
    assignments: assignments.map((a) =>
      a.duId === duId ? { ...a, userId: '', openingFloat: 0 } : a,
    ),
    terminalLinks: terminalLinks.filter((t) => t.duId !== duId),
  };
}
