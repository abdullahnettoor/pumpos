import { eq, and, sql } from 'drizzle-orm';
import { schema, type DbClient } from '@pump/db';
import type {
  PartyBalanceSnapshot,
  PartyBalanceSnapshotReader,
  PartyBalanceSnapshotRepository,
  PartyBalanceSnapshotSource,
} from '@pump/core';
import { onCustomerLedger } from '../customer-ledger-sql.js';
import { supplierSignedAmount } from '../supplier-ledger-sql.js';
import { round2 } from '@pump/shared';

export class DrizzlePartyBalanceSnapshotRepository
  implements PartyBalanceSnapshotReader, PartyBalanceSnapshotRepository
{
  constructor(private readonly db: DbClient) {}

  async findByStationDate(
    organizationId: string,
    stationId: string,
    businessDate: string,
  ): Promise<PartyBalanceSnapshot | null> {
    const [row] = await this.db
      .select()
      .from(schema.partyBalanceSnapshots)
      .where(
        and(
          eq(schema.partyBalanceSnapshots.organizationId, organizationId),
          eq(schema.partyBalanceSnapshots.stationId, stationId),
          eq(schema.partyBalanceSnapshots.businessDate, businessDate),
        ),
      )
      .limit(1);
    if (!row) return null;
    return {
      id: row.id,
      organizationId: row.organizationId,
      stationId: row.stationId,
      businessDate: row.businessDate,
      totalDebtors: Number(row.totalDebtors),
      totalPayables: Number(row.totalPayables),
      perParty: row.perParty as PartyBalanceSnapshot['perParty'],
      generatedAt: row.generatedAt.toISOString(),
    };
  }

  async save(snapshot: PartyBalanceSnapshot): Promise<void> {
    await this.db
      .insert(schema.partyBalanceSnapshots)
      .values({
        id: snapshot.id,
        organizationId: snapshot.organizationId,
        stationId: snapshot.stationId,
        businessDate: snapshot.businessDate,
        totalDebtors: snapshot.totalDebtors.toFixed(2),
        totalPayables: snapshot.totalPayables.toFixed(2),
        perParty: snapshot.perParty,
        generatedAt: new Date(snapshot.generatedAt),
      })
      .onConflictDoNothing({
        target: [
          schema.partyBalanceSnapshots.organizationId,
          schema.partyBalanceSnapshots.stationId,
          schema.partyBalanceSnapshots.businessDate,
        ],
      });
  }

  async readAtDate(
    organizationId: string,
    stationId: string,
    businessDate: string,
  ): Promise<PartyBalanceSnapshotSource> {
    const debtorRows = (await this.db.execute(sql`
      WITH debtor_entries AS (
        SELECT ct.customer_id AS party_id,
               CASE WHEN ct.transaction_type = 'Collection' THEN -ct.amount ELSE ct.amount END AS signed
        FROM customer_transactions ct
        JOIN business_days bd
          ON bd.id = ct.business_day_id
         AND bd.organization_id = ${organizationId}
        JOIN customers cu
          ON cu.id = ct.customer_id
         AND cu.organization_id = ${organizationId}
        WHERE bd.organization_id = ${organizationId}
          AND bd.station_id = ${stationId}
          AND bd.business_date <= ${businessDate}
          AND ct.customer_id IS NOT NULL
          AND ct.transaction_type NOT IN ('OMC Sale', 'Collection')
          AND ${onCustomerLedger('ct')}
        UNION ALL
        SELECT co.customer_id AS party_id, -co.amount AS signed
        FROM collections co
        JOIN customers cu
          ON cu.id = co.customer_id
         AND cu.organization_id = ${organizationId}
        WHERE co.organization_id = ${organizationId}
          AND co.station_id = ${stationId}
          AND co.entry_date <= ${businessDate}
      )
      SELECT party_id AS "partyId", SUM(signed)::text AS balance
      FROM debtor_entries
      GROUP BY party_id
      HAVING SUM(signed) > 0
    `)) as unknown as Array<{ partyId: string; balance: unknown }>;

    const payableRows = (await this.db.execute(sql`
      SELECT st.supplier_id AS "partyId", SUM(${supplierSignedAmount('st')})::text AS balance
      FROM supplier_transactions st
      JOIN suppliers su
        ON su.id = st.supplier_id
       AND su.organization_id = ${organizationId}
      WHERE st.organization_id = ${organizationId}
        AND st.station_id = ${stationId}
        AND st.entry_date <= ${businessDate}
      GROUP BY st.supplier_id
      HAVING SUM(${supplierSignedAmount('st')}) > 0
    `)) as unknown as Array<{ partyId: string; balance: unknown }>;

    const debtors: Record<string, number> = {};
    let totalDebtors = 0;
    for (const row of debtorRows) {
      const balance = round2(Number(row.balance));
      debtors[row.partyId] = balance;
      totalDebtors += balance;
    }

    const payables: Record<string, number> = {};
    let totalPayables = 0;
    for (const row of payableRows) {
      const balance = round2(Number(row.balance));
      payables[row.partyId] = balance;
      totalPayables += balance;
    }

    return {
      totalDebtors: round2(totalDebtors),
      totalPayables: round2(totalPayables),
      perParty: { debtors, payables },
    };
  }
}
