import { and, eq, gte, inArray, lte, or } from 'drizzle-orm';
import { schema, type DbClient } from '@pump/db';
import type {
  PosReconciliationQuery,
  PosReconciliationReader,
  PosReconciliationSource,
} from '@pump/core';

/**
 * Reads finalized Shifts (with Shift Summary payment splits), Handover Terminal
 * Entries, Payment Terminals, and Settlement / Bank Charge Ledger Entries in a
 * fixed four-query read.
 */
export class DrizzlePosReconciliationReader implements PosReconciliationReader {
  constructor(private readonly db: DbClient) {}

  async read(query: PosReconciliationQuery): Promise<PosReconciliationSource> {
    const [shiftRows, terminalEntryRows, settlementRows, terminalRows] = await Promise.all([
      this.db
        .select({
          shiftId: schema.shifts.id,
          businessDate: schema.businessDays.businessDate,
          snapshotData: schema.shiftSummaries.snapshotData,
        })
        .from(schema.shifts)
        .innerJoin(
          schema.businessDays,
          and(
            eq(schema.shifts.businessDayId, schema.businessDays.id),
            eq(schema.businessDays.organizationId, query.organizationId),
            eq(schema.businessDays.stationId, query.stationId),
          ),
        )
        .innerJoin(schema.shiftSummaries, eq(schema.shiftSummaries.shiftId, schema.shifts.id))
        .where(
          and(
            eq(schema.shifts.organizationId, query.organizationId),
            eq(schema.shifts.stationId, query.stationId),
            inArray(schema.shifts.status, ['CLOSED', 'LOCKED']),
            gte(schema.businessDays.businessDate, query.from),
            lte(schema.businessDays.businessDate, query.to),
          ),
        ),

      this.db
        .select({
          businessDate: schema.businessDays.businessDate,
          terminalId: schema.handoverTerminalEntries.terminalId,
          terminalLabel: schema.paymentTerminals.label,
          clearingAccountId: schema.paymentTerminals.clearingAccountId,
          cardAmount: schema.handoverTerminalEntries.cardAmount,
          upiAmount: schema.handoverTerminalEntries.upiAmount,
          batchRef: schema.handoverTerminalEntries.batchRef,
        })
        .from(schema.handoverTerminalEntries)
        .innerJoin(
          schema.shifts,
          and(
            eq(schema.handoverTerminalEntries.shiftId, schema.shifts.id),
            eq(schema.shifts.organizationId, query.organizationId),
            eq(schema.shifts.stationId, query.stationId),
            inArray(schema.shifts.status, ['CLOSED', 'LOCKED']),
          ),
        )
        .innerJoin(
          schema.businessDays,
          and(
            eq(schema.shifts.businessDayId, schema.businessDays.id),
            eq(schema.businessDays.organizationId, query.organizationId),
            eq(schema.businessDays.stationId, query.stationId),
            gte(schema.businessDays.businessDate, query.from),
            lte(schema.businessDays.businessDate, query.to),
          ),
        )
        .innerJoin(
          schema.paymentTerminals,
          and(
            eq(schema.handoverTerminalEntries.terminalId, schema.paymentTerminals.id),
            eq(schema.paymentTerminals.organizationId, query.organizationId),
            eq(schema.paymentTerminals.stationId, query.stationId),
          ),
        )
        .where(
          and(
            eq(schema.handoverTerminalEntries.organizationId, query.organizationId),
            eq(schema.handoverTerminalEntries.stationId, query.stationId),
          ),
        ),

      this.db
        .select({
          entryDate: schema.ledgerEntries.entryDate,
          accountId: schema.ledgerEntries.accountId,
          accountType: schema.financialAccounts.accountType,
          terminalId: schema.ledgerEntries.terminalId,
          sourceType: schema.ledgerEntries.sourceType,
          amount: schema.ledgerEntries.amount,
          notes: schema.ledgerEntries.notes,
        })
        .from(schema.ledgerEntries)
        .innerJoin(
          schema.financialAccounts,
          and(
            eq(schema.ledgerEntries.accountId, schema.financialAccounts.id),
            eq(schema.financialAccounts.organizationId, query.organizationId),
            inArray(schema.financialAccounts.accountType, ['MERCHANT_CLEARING', 'CMS']),
          ),
        )
        .where(
          and(
            eq(schema.ledgerEntries.organizationId, query.organizationId),
            eq(schema.ledgerEntries.stationId, query.stationId),
            or(
              and(
                eq(schema.financialAccounts.accountType, 'MERCHANT_CLEARING'),
                eq(schema.ledgerEntries.direction, 'out'),
                inArray(schema.ledgerEntries.sourceType, ['SETTLEMENT', 'BANK_CHARGE']),
              ),
              and(
                eq(schema.financialAccounts.accountType, 'CMS'),
                eq(schema.ledgerEntries.direction, 'in'),
                eq(schema.ledgerEntries.sourceType, 'SALE_OMC'),
              ),
            ),
            gte(schema.ledgerEntries.entryDate, query.from),
            lte(schema.ledgerEntries.entryDate, query.settledTo),
          ),
        ),

      this.db
        .select({
          id: schema.paymentTerminals.id,
          label: schema.paymentTerminals.label,
          clearingAccountId: schema.paymentTerminals.clearingAccountId,
        })
        .from(schema.paymentTerminals)
        .where(
          and(
            eq(schema.paymentTerminals.organizationId, query.organizationId),
            eq(schema.paymentTerminals.stationId, query.stationId),
          ),
        ),
    ]);

    return {
      shifts: shiftRows.map((r) => ({
        shiftId: r.shiftId,
        businessDate: r.businessDate,
        snapshot: (r.snapshotData ?? {}) as PosReconciliationSource['shifts'][number]['snapshot'],
      })),
      terminalEntries: terminalEntryRows.map((e) => ({
        businessDate: e.businessDate,
        terminalId: e.terminalId,
        terminalLabel: e.terminalLabel,
        clearingAccountId: e.clearingAccountId ?? null,
        cardAmount: Number(e.cardAmount ?? 0),
        upiAmount: Number(e.upiAmount ?? 0),
        batchRef: e.batchRef ?? null,
      })),
      settlements: settlementRows.map((s) => ({
        entryDate: s.entryDate,
        accountId: s.accountId,
        accountType: s.accountType,
        terminalId: s.terminalId ?? null,
        sourceType: s.sourceType as 'SETTLEMENT' | 'BANK_CHARGE' | 'SALE_OMC',
        amount: Number(s.amount ?? 0),
        notes: s.notes ?? null,
      })),
      terminals: terminalRows.map((t) => ({
        id: t.id,
        label: t.label,
        clearingAccountId: t.clearingAccountId ?? null,
      })),
    };
  }
}
