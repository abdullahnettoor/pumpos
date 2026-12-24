import {
  handoverExpenseSchema,
  round2 as roundMoney,
  roundQty,
  type HandoverExpense,
  type HandoverExpenseInput,
  type Product,
} from '@pump/shared';
import { formatQuantity } from '../../utils/format.js';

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

export interface OwnUseNozzleOption {
  nozzleId: string;
  nozzleName: string;
  productName: string;
  unitPrice: number | string | null;
  unit?: string;
  productId?: string | null;
}

export interface OwnUseStockOption {
  id: string;
  fuel: boolean;
  label: string;
  unit: string;
  price: number;
}

export function blankExpenseDraft(
  key: string,
  mode: ExpenseDraft['mode'] = 'CASH_DRAWER',
): ExpenseDraft {
  return {
    key,
    mode,
    categoryId: '',
    amount: '',
    quantity: '',
    unitPrice: 0,
    vehicleNumber: '',
    note: '',
  };
}

export function buildOwnUseStockOptions(
  nozzles: readonly OwnUseNozzleOption[],
  products: readonly Product[] = [],
): OwnUseStockOption[] {
  return [
    ...nozzles
      .filter((n) => n.productId)
      .map((n) => ({
        id: n.nozzleId,
        fuel: true,
        label: `${n.nozzleName} · ${n.productName}`,
        unit: n.unit ?? 'L',
        price: Number(n.unitPrice),
      })),
    ...products
      .filter(
        (p) =>
          p.isActive !== false &&
          p.productType &&
          p.productType !== 'FUEL' &&
          p.stockTracked !== false &&
          (p.inventoryType == null || p.inventoryType === 'ITEM'),
      )
      .map((p) => ({
        id: String(p.id),
        fuel: false,
        label: String(p.name),
        unit: String(p.unit ?? ''),
        price: Number(p.sellingPrice),
      })),
  ];
}

export function formatExpenseDetail(
  row: ExpenseDraft,
  stock: readonly OwnUseStockOption[],
): string {
  if (row.mode === 'CASH_DRAWER') {
    return ['Paid from drawer', row.note.trim()].filter(Boolean).join(' · ');
  }
  const stockItem = stock.find((s) => s.id === (row.nozzleId ?? row.productId));
  return [
    stockItem?.label ?? (row.nozzleId ? 'Fuel own use' : 'Product own use'),
    Number(row.quantity) > 0 ? formatQuantity(Number(row.quantity), stockItem?.unit ?? '') : null,
    row.vehicleNumber.trim() || null,
    row.note.trim() || null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Inline validation hint shown once the operator has typed a value that still fails validation. */
export function expenseDraftHint(draft: ExpenseDraft): string | null {
  if (expenseLine(draft).input) return null;
  if (draft.mode === 'CASH_DRAWER') {
    if (!draft.amount.trim()) return null;
    if (!draft.categoryId) return 'Choose an expense category.';
    return 'Enter a positive amount with up to 2 decimals.';
  }
  if (!draft.quantity.trim()) return null;
  if (!draft.categoryId) return 'Choose an expense category.';
  if (!(draft.nozzleId || draft.productId)) return 'Choose a nozzle or product.';
  return 'Enter a positive quantity with up to 3 decimals.';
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
