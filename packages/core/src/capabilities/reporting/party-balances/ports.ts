export interface PartyBalanceSnapshot {
  id: string;
  organizationId: string;
  stationId: string;
  businessDate: string;
  totalDebtors: number;
  totalPayables: number;
  perParty: {
    debtors: Record<string, number>;
    payables: Record<string, number>;
  };
  generatedAt: string;
}

export interface PartyBalanceSnapshotSource {
  totalDebtors: number;
  totalPayables: number;
  perParty: PartyBalanceSnapshot['perParty'];
}

export interface PartyBalanceSnapshotReader {
  readAtDate(
    organizationId: string,
    stationId: string,
    businessDate: string,
  ): Promise<PartyBalanceSnapshotSource>;
}

export interface PartyBalanceSnapshotRepository {
  findByStationDate(
    organizationId: string,
    stationId: string,
    businessDate: string,
  ): Promise<PartyBalanceSnapshot | null>;
  save(snapshot: PartyBalanceSnapshot): Promise<void>;
}
