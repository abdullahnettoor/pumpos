import type { ShiftPlanStatus } from '../schemas/shift-plans.js';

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

export interface UpcomingPlanDu {
  duId: string;
  duCode: string;
  duName: string;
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
  dus: UpcomingPlanDu[];
}
