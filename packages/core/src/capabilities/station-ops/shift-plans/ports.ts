import type {
  ShiftPlanAssignmentInput,
  ShiftPlanEditableStatus,
  ShiftPlanStatus,
  ShiftPlanTerminalLinkInput,
} from '@pump/shared';

export interface ShiftPlanAssignment {
  duId: string;
  duCode: string;
  duName: string;
  userId: string;
  userName: string;
}

export interface ShiftPlanTerminalLink {
  terminalId: string;
  terminalLabel: string;
  terminalCode: string | null;
  duId: string | null;
}

export interface ShiftPlanWithAssignments {
  id: string;
  organizationId: string;
  stationId: string;
  businessDate: string; // YYYY-MM-DD
  shiftTemplateId: string;
  templateName: string;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  status: ShiftPlanStatus;
  openedShiftId: string | null;
  notes: string | null;
  createdBy: string;
  updatedBy: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  assignments: ShiftPlanAssignment[];
  terminalLinks: ShiftPlanTerminalLink[];
}

/** Strictly self-scoped upcoming plan projection for mobile/staff reads. */
export interface UserUpcomingPlan {
  planId: string;
  stationId: string;
  stationName: string;
  stationCode: string;
  businessDate: string;
  shiftTemplateId: string;
  templateName: string;
  startTime: string;
  endTime: string;
  dus: { duId: string; duCode: string; duName: string }[];
}

export interface CreateShiftPlanRecordInput {
  id: string;
  organizationId: string;
  stationId: string;
  businessDate: string;
  shiftTemplateId: string;
  status: ShiftPlanStatus;
  notes: string | null;
  createdBy: string;
  nowIso: string;
  assignments: ShiftPlanAssignmentInput[];
  terminalLinks: ShiftPlanTerminalLinkInput[];
}

export interface UpdateShiftPlanPatch {
  status?: ShiftPlanEditableStatus;
  notes?: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface UpdateShiftPlanChildren {
  assignments?: ShiftPlanAssignmentInput[];
  terminalLinks?: ShiftPlanTerminalLinkInput[];
}

export interface ShiftPlanRepository {
  listByStationDateRange(
    organizationId: string,
    stationId: string,
    fromDate: string,
    toDate: string,
  ): Promise<ShiftPlanWithAssignments[]>;
  listUpNextByStation(
    organizationId: string,
    stationId: string,
    businessDates: string[],
  ): Promise<ShiftPlanWithAssignments[]>;
  listUpcomingForUser(
    organizationId: string,
    userId: string,
    fromDate: string,
    toDate: string,
    stationIds?: string[],
  ): Promise<UserUpcomingPlan[]>;
  findById(organizationId: string, planId: string): Promise<ShiftPlanWithAssignments | null>;
  findActiveBySlot(
    organizationId: string,
    stationId: string,
    businessDate: string,
    shiftTemplateId: string,
  ): Promise<ShiftPlanWithAssignments | null>;
  create(input: CreateShiftPlanRecordInput): Promise<ShiftPlanWithAssignments>;
  update(
    organizationId: string,
    planId: string,
    patch: UpdateShiftPlanPatch,
    children?: UpdateShiftPlanChildren,
  ): Promise<ShiftPlanWithAssignments>;
  archive(
    organizationId: string,
    planId: string,
    updatedBy: string,
    archivedAt: string,
  ): Promise<void>;
  markOpened(
    organizationId: string,
    planId: string,
    shiftId: string,
    updatedBy: string,
    updatedAt: string,
  ): Promise<void>;
  reopenFromCancelledShift(
    organizationId: string,
    shiftId: string,
    updatedBy: string,
    updatedAt: string,
  ): Promise<void>;
}

/**
 * Active template and payment-terminal lookup port for shift planning.
 * Reuses `InServiceDispenserReader` and `StaffDirectory` from `shifts/open-shift.ts`
 * so eligibility rules stay identical between planning and opening.
 */
export interface ShiftPlanResourceReader {
  findActiveTemplates(
    organizationId: string,
    templateIds: string[],
  ): Promise<Map<string, { id: string; name: string; startTime: string; endTime: string }>>;
  findActiveTerminalIds(
    organizationId: string,
    stationId: string,
    terminalIds: string[],
  ): Promise<Set<string>>;
}
