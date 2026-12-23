import { round2, roundQty, type HandoverExpense, type HandoverExpenseInput } from '@pump/shared';
import { err, ok, validationError, type Result } from '../../../kernel/index.js';
import type { AcceptedHandoverReading, HandoverContext, HandoverNozzleReading } from './ports.js';

/** Check cumulative litres, including when an older client edits just the readings. */
export function validateOwnUse(
  expenses: HandoverExpense[],
  readings: AcceptedHandoverReading[],
): Result<HandoverExpense[]> {
  const remaining = new Map(readings.map((r) => [r.nozzleId, roundQty(r.netVolume)]));
  for (const e of expenses) {
    if (!e.nozzleId) continue;
    const left = roundQty((remaining.get(e.nozzleId) ?? 0) - roundQty(Number(e.quantity)));
    if (left < 0)
      return err(validationError('Own use exceeds net metered volume', { nozzleId: e.nozzleId }));
    remaining.set(e.nozzleId, left);
  }
  return ok(expenses);
}

export function stageExpenses(
  inputs: HandoverExpenseInput[] | undefined,
  source: HandoverContext,
  nozzles: HandoverNozzleReading[],
  readings: AcceptedHandoverReading[],
  newId: () => string,
): Result<HandoverExpense[]> {
  if (inputs === undefined) return validateOwnUse(source.expenses ?? [], readings);
  const expenses: HandoverExpense[] = [];
  for (const e of inputs) {
    if (!source.expenseCategoryIds?.includes(e.categoryId))
      return err(validationError('Invalid expense category'));
    const common = {
      id: newId(),
      categoryId: e.categoryId,
      note: e.note ?? null,
      postedExpenseId: null,
    };
    if (e.mode === 'CASH_DRAWER') {
      expenses.push({
        ...common,
        mode: e.mode,
        amount: e.amount,
        productId: null,
        nozzleId: null,
        unitPrice: null,
        quantity: null,
        vehicleNumber: null,
      });
      continue;
    }
    const matching = nozzles.filter((n) =>
      e.nozzleId ? n.nozzleId === e.nozzleId : n.productId === e.productId,
    );
    if (matching.length > 1) return err(validationError('Choose the nozzle used for this product'));
    const nozzle = matching[0];
    const productId = nozzle?.productId ?? e.productId;
    if (
      !productId ||
      (e.nozzleId && !nozzle) ||
      (nozzle && nozzle.productId !== productId) ||
      (e.productId && e.productId !== productId)
    )
      return err(validationError('Invalid nozzle or product for this dispenser'));
    const unitPrice = Number(nozzle ? nozzle.unitPrice : source.merchandisePrices?.[productId]);
    const amount = round2(e.quantity * unitPrice);
    if (!(unitPrice > 0 && unitPrice < 1e8 && amount > 0 && amount < 1e10))
      return err(validationError('Invalid own use price or amount'));
    expenses.push({
      ...common,
      mode: e.mode,
      productId,
      nozzleId: nozzle?.nozzleId ?? null,
      quantity: e.quantity,
      unitPrice,
      amount,
      vehicleNumber: e.vehicleNumber ?? null,
    });
  }
  return validateOwnUse(expenses, readings);
}
