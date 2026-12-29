export interface OpenShiftIdentity {
  id: string;
  businessDate: string | null;
  shiftSequence: number | null;
  templateName: string;
  openedAt: string;
  duCodes: string[];
}

export interface BusyShiftOwner {
  shiftId: string;
  shiftLabel: string;
}

/** The compact open-Shift row from GET /shifts/dashboard-summary. */
export interface DashboardOpenShift extends OpenShiftIdentity {
  businessDayId: string;
  openedByName: string;
  openingCash: string;
  elapsedSeconds: number;
}

export interface BusyShiftResources {
  duIds: Record<string, BusyShiftOwner>;
  attendantIds: Record<string, BusyShiftOwner>;
  terminalIds: Record<string, BusyShiftOwner>;
}
