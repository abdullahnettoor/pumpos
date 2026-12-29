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

export interface BusyShiftResources {
  duIds: Record<string, BusyShiftOwner>;
  attendantIds: Record<string, BusyShiftOwner>;
  terminalIds: Record<string, BusyShiftOwner>;
}
