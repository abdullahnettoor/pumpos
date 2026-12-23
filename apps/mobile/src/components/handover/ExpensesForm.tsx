import React, { useRef, useState } from 'react';
import type { ExpenseCategory, Product } from '@pump/shared';
import {
  DataSection,
  blankExpenseDraft,
  buildOwnUseStockOptions,
  expenseDraftHint,
  expenseLine,
  formatExpenseDetail,
  inr,
  useExpenseCategories,
  useProducts,
  type DrawerExpenses,
  type ExpenseDraft,
} from '@pump/ui';
import type { AssignedNozzle } from '../../lib/handover/model.js';
import { AddButton, NumberField, SelectField, TextField } from './Fields.js';
import { TrashIcon } from './icons.js';

/**
 * Mobile-native inline Expenses & own use editor for one DU, matching
 * CustomerSaleForm's pill toggle, compact saved rows, and mobile input fields.
 */
export const ExpensesForm: React.FC<{
  value: DrawerExpenses;
  disabled: boolean;
  nozzles: readonly AssignedNozzle[];
  onChange: (value: DrawerExpenses) => void;
}> = ({ value, disabled, nozzles, onChange }) => {
  const nextKey = useRef(0);
  const [open, setOpen] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<ExpenseDraft>(() => blankExpenseDraft('draft-init'));

  const needsCategories = open || value.rows.length > 0;
  const needsProducts =
    (open && draft.mode === 'STOCK_OWN_USE') ||
    value.rows.some((row) => row.mode === 'STOCK_OWN_USE');
  const categories = useExpenseCategories({ enabled: needsCategories });
  const products = useProducts({ enabled: needsProducts });

  const heads = categories.data ?? [];
  const headById = new Map(heads.map((c: ExpenseCategory) => [c.id, c.name]));
  const stock = buildOwnUseStockOptions(nozzles, products.data);

  const start = (mode: ExpenseDraft['mode']) => {
    setEditingKey(null);
    setDraft(blankExpenseDraft(`draft-${nextKey.current++}`, mode));
    setOpen(true);
  };

  const openEdit = (row: ExpenseDraft) => {
    setEditingKey(row.key);
    const selected = stock.find((s) => s.id === (row.nozzleId ?? row.productId));
    setDraft(
      selected && row.mode === 'STOCK_OWN_USE' ? { ...row, unitPrice: selected.price } : row,
    );
    setOpen(true);
  };

  const close = () => {
    setOpen(false);
    setEditingKey(null);
  };

  const updateDraft = (patch: Partial<ExpenseDraft>) => {
    setDraft((prev) => {
      const next = { ...prev, ...patch };
      if (next.mode === 'STOCK_OWN_USE') {
        const selected = stock.find((s) => s.id === (next.nozzleId ?? next.productId));
        if (selected) next.unitPrice = selected.price;
      }
      return next;
    });
  };

  const draftLine = expenseLine(draft);
  const hint = expenseDraftHint(draft);

  const commit = () => {
    if (!draftLine.input) return;
    const nextRows = editingKey
      ? value.rows.map((r) => (r.key === editingKey ? draft : r))
      : [...value.rows, draft];
    onChange({ edited: true, rows: nextRows });
    close();
  };

  const removeRow = (key: string) => {
    onChange({ edited: true, rows: value.rows.filter((r) => r.key !== key) });
    if (editingKey === key) close();
  };

  const selectedStockId = draft.nozzleId ?? draft.productId ?? '';
  const stagedFuel =
    draft.mode === 'STOCK_OWN_USE' && !draft.nozzleId && draft.productId
      ? products.data?.find(
          (p: Product): p is Product => p.productType === 'FUEL' && p.id === draft.productId,
        )
      : undefined;

  return (
    <div className="flex flex-col gap-2.5">
      {value.rows.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {value.rows.map((row, index) => {
            const line = expenseLine(row);
            const rowAmount = value.edited ? line.amount : (row.acceptedAmount ?? line.amount);
            const headName = headById.get(row.categoryId) ?? 'Expense';
            const detail = formatExpenseDetail(row, stock);
            return (
              <li
                key={row.key}
                className="flex items-center gap-2.5 rounded-xl border border-line bg-card-alt px-3 py-2.5"
              >
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => openEdit(row)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-[13px] font-semibold text-text-high">{headName}</p>
                  <p className="num truncate text-xs text-text-muted">{detail}</p>
                </button>
                <b className="num text-[13px] font-medium text-text-high">{inr(rowAmount)}</b>
                <button
                  type="button"
                  onClick={() => removeRow(row.key)}
                  disabled={disabled}
                  className="hit-44 grid h-8 w-8 flex-shrink-0 place-items-center rounded-lg border border-line text-bad-fg disabled:opacity-50"
                  aria-label={`Remove expense ${index + 1}`}
                >
                  <TrashIcon />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {!open ? (
        <div className="grid grid-cols-2 gap-2">
          <AddButton onClick={() => start('CASH_DRAWER')}>+ Cash expense</AddButton>
          <AddButton onClick={() => start('STOCK_OWN_USE')}>+ Fuel / stock</AddButton>
        </div>
      ) : (
        <DataSection
          title={
            draft.mode === 'STOCK_OWN_USE'
              ? 'expense categories and products'
              : 'expense categories'
          }
          query={draft.mode === 'STOCK_OWN_USE' ? [categories, products] : categories}
          shape="bare"
          placeholderHeight={120}
          enabled
          isEmpty={heads.length === 0}
          empty={
            <div className="flex items-center justify-between gap-2 rounded-xl border border-line-strong p-3">
              <p className="text-xs text-text-muted">No expense categories available.</p>
              <button
                type="button"
                onClick={close}
                className="h-9 rounded-lg border border-line-strong px-3 text-xs font-semibold text-text-muted"
              >
                Close
              </button>
            </div>
          }
        >
          <div className="flex flex-col gap-2.5 rounded-xl border border-line-strong p-3">
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-card-alt p-[3px]">
              {(
                [
                  ['CASH_DRAWER', 'Cash from drawer'],
                  ['STOCK_OWN_USE', 'Fuel / stock'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => updateDraft({ mode })}
                  aria-pressed={draft.mode === mode}
                  className={`rounded-lg py-1.5 text-xs font-semibold ${
                    draft.mode === mode ? 'bg-card text-text-high shadow-chip' : 'text-text-muted'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <SelectField
              label="Expense category"
              value={draft.categoryId}
              onChange={(categoryId) => updateDraft({ categoryId })}
            >
              <option value="">Choose a category…</option>
              {heads.map((c: ExpenseCategory) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>

            {draft.mode === 'CASH_DRAWER' ? (
              <NumberField
                label="Amount (₹)"
                value={draft.amount}
                onChange={(amount) => updateDraft({ amount })}
              />
            ) : (
              <>
                <SelectField
                  label="Fuel or product"
                  value={selectedStockId}
                  onChange={(val) => {
                    const item = stock.find((s) => s.id === val);
                    updateDraft({
                      nozzleId: item?.fuel ? item.id : undefined,
                      productId: item?.fuel ? undefined : item?.id,
                      unitPrice: item?.price ?? 0,
                    });
                  }}
                >
                  <option value="">Choose a nozzle or product…</option>
                  {stagedFuel && (
                    <option value={draft.productId}>
                      {stagedFuel.name} · {inr(draft.unitPrice)}/{stagedFuel.unit ?? 'L'}
                    </option>
                  )}
                  {stock.map((s) => (
                    <option key={s.id} value={s.id} disabled={!(s.price > 0)}>
                      {s.label} · {inr(s.price)}
                      {s.unit && `/${s.unit}`}
                    </option>
                  ))}
                </SelectField>
                <div className="grid grid-cols-2 items-end gap-2">
                  <NumberField
                    label="Quantity"
                    ariaLabel="Quantity for own use"
                    value={draft.quantity}
                    onChange={(quantity) => updateDraft({ quantity })}
                  />
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold text-text-muted">Amount (₹)</span>
                    <output className="num flex h-[46px] items-center justify-end rounded-xl border border-dashed border-line bg-card-alt px-3 text-base font-medium text-text-high">
                      {inr(draftLine.amount)}
                    </output>
                  </div>
                </div>
                <TextField
                  label="Vehicle no. (optional)"
                  value={draft.vehicleNumber}
                  placeholder="e.g. KL01AB1234"
                  onChange={(vehicleNumber) => updateDraft({ vehicleNumber })}
                />
              </>
            )}

            <TextField
              label="Note (optional)"
              value={draft.note}
              placeholder="Optional remarks"
              onChange={(note) => updateDraft({ note })}
            />

            {hint && <p className="text-xs text-bad-fg">{hint}</p>}

            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                onClick={close}
                disabled={disabled}
                className="h-10 rounded-xl border border-line-strong text-[13px] font-semibold text-text-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={commit}
                disabled={disabled || !draftLine.input}
                className="h-10 rounded-xl bg-accent text-[13px] font-semibold text-on-accent disabled:opacity-50"
              >
                {editingKey ? 'Save entry' : 'Add entry'}
              </button>
            </div>
          </div>
        </DataSection>
      )}
    </div>
  );
};
