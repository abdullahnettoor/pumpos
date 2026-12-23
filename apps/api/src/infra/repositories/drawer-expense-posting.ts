import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { schema, type DbClient } from '@pump/db';
import {
  VoidExpense,
  ok,
  type CloseShiftDeps,
  type EventPublisher,
  type HandoverPostingReverser,
} from '@pump/core';
import { LedgerPostingService } from '../ledger-posting.js';
import { SequenceDocumentNumberGenerator } from '../doc-numbers.js';
import { DrizzleTenantReferenceReader } from './tenant-reference-reader.js';
import { DrizzleExpenseRepository } from './finance-repositories.js';
import { DrizzleFinancialAccountRepository } from './finance-account-repositories.js';

const t = schema.handoverExpenses;
export function drawerExpensePosting(
  tx: DbClient,
  organizationId: string,
  shiftId: string,
): NonNullable<CloseShiftDeps['drawerExpenses']> {
  const ledger = new LedgerPostingService(tx);
  return {
    references: new DrizzleTenantReferenceReader(tx),
    accounts: new DrizzleFinancialAccountRepository(tx),
    expenses: new DrizzleExpenseRepository(tx),
    docNumbers: new SequenceDocumentNumberGenerator(tx, organizationId),
    cashAccount: (org, station) => ledger.cashInHand(org, station),
    async postAndLink(id, expense) {
      await ledger.postExpense(expense);
      const linked = await tx
        .update(t)
        .set({ postedExpenseId: expense.id })
        .where(
          and(
            eq(t.organizationId, organizationId),
            eq(t.stationId, expense.stationId),
            eq(t.shiftId, shiftId),
            eq(t.id, id),
            isNull(t.postedExpenseId),
          ),
        )
        .returning({ id: t.id });
      if (!linked.length) throw new Error('Drawer expense already posted or missing');
    },
  };
}

/** Called by ReopenShift under its station and shift locks. Leave product sales intact. */
export function handoverPostingReverser(
  tx: DbClient,
  events: EventPublisher,
): HandoverPostingReverser {
  return {
    async reverseForShift(shift, ctx) {
      const sm = schema.stockMovements;
      await tx
        .delete(sm)
        .where(
          and(
            eq(sm.shiftId, shift.id),
            eq(sm.businessDayId, shift.businessDayId),
            inArray(sm.referenceType, ['reading', 'handover_expense']),
          ),
        );
      const posted = and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.stationId, shift.stationId),
        eq(t.shiftId, shift.id),
        isNotNull(t.postedExpenseId),
      );
      const rows = await tx.select({ id: t.postedExpenseId }).from(t).where(posted);
      const voidExpense = new VoidExpense({ expenses: new DrizzleExpenseRepository(tx), events });
      const ledger = new LedgerPostingService(tx);
      for (const { id } of rows) {
        if (!id) continue;
        const result = await voidExpense.execute({ id, reason: 'Shift reopened' }, ctx, shift.id);
        if (!result.success) return result;
        await ledger.reverseExpense(id);
      }
      if (rows.length) await tx.update(t).set({ postedExpenseId: null }).where(posted);
      return ok(undefined);
    },
  };
}
