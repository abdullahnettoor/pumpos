import {
  handoverExpenseSchema,
  round2 as roundMoney,
  roundQty,
  type HandoverExpense,
  type HandoverExpenseInput,
} from '@pump/shared';

export interface ExpenseDraft {
  key: string;
  mode: HandoverExpenseInput['mode'];
  categoryId: string;
  amount: string;
  acceptedAmount?: number;
  nozzleId?: string;
  productId?: string;
  quantity: string;
  unitPrice: number;
  vehicleNumber: string;
  note: string;
}

export interface DrawerExpenses {
  rows: ExpenseDraft[];
  edited: boolean;
}

export function seedExpenses(expenses: HandoverExpense[] = []): DrawerExpenses {
  return {
    edited: false,
    rows: expenses.map((e) => ({
      key: e.id,
      mode: e.mode,
      categoryId: e.categoryId,
      amount: e.mode === 'CASH_DRAWER' ? String(e.amount) : '',
      acceptedAmount: e.amount,
      note: e.note ?? '',
      nozzleId: e.nozzleId ?? undefined,
      productId: e.nozzleId ? undefined : (e.productId ?? undefined),
      unitPrice: Number(e.unitPrice),
      quantity: String(e.quantity ?? ''),
      vehicleNumber: e.vehicleNumber ?? '',
    })),
  };
}

export function expenseLine(row: ExpenseDraft) {
  const common = { categoryId: row.categoryId, note: row.note.trim() || undefined };
  const cash = row.mode === 'CASH_DRAWER';
  const amount = cash
    ? Number(row.amount)
    : roundMoney(roundQty(Number(row.quantity)) * row.unitPrice);
  const result = handoverExpenseSchema.safeParse(
    cash
      ? { ...common, mode: row.mode, amount }
      : {
          ...common,
          mode: row.mode,
          ...(row.nozzleId ? { nozzleId: row.nozzleId } : { productId: row.productId }),
          quantity: Number(row.quantity),
          vehicleNumber: row.vehicleNumber.trim() || undefined,
        },
  );
  return { amount, input: result.success && amount > 0 && amount < 1e10 ? result.data : null };
}

/** Only metered fuel was included in the sales from which cash is expected. */
export function expensePreview(state?: DrawerExpenses) {
  let drawerExpenses = 0,
    ownUse = 0,
    merchandise = 0;
  const inputs: HandoverExpenseInput[] = [];
  for (const row of state?.rows ?? []) {
    const line = expenseLine(row);
    if (!line.input && state?.edited) continue;
    if (line.input) inputs.push(line.input);
    const amount = state?.edited ? line.amount : (row.acceptedAmount ?? line.amount);
    if (row.mode === 'CASH_DRAWER') drawerExpenses += amount;
    else if (row.nozzleId) ownUse += amount;
    else merchandise += amount;
  }
  const invalid = !!state?.edited && inputs.length !== state.rows.length;
  return {
    drawerExpenses: roundMoney(drawerExpenses),
    ownUse: roundMoney(ownUse),
    merchandise: roundMoney(merchandise),
    invalid,
    // Omission preserves staged rows. An explicit empty list removes them.
    payload: state?.edited && !invalid ? { expenses: inputs } : {},
  };
}
