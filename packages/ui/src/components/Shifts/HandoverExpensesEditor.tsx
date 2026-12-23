import React, { useState } from 'react';
import type { ExpenseCategory, Product } from '@pump/shared';
import { Button, DataSection, Icon, Input, SegmentedControl, Select } from '../../pump-ds/index.js';
import { useExpenseCategories, useProducts } from '../../query/hooks.js';
import { formatMoney, formatQuantity } from '../../utils/format.js';
import {
  expenseLine,
  expensePreview,
  type DrawerExpenses,
  type ExpenseDraft,
} from './handoverExpenses.js';

interface Props {
  value: DrawerExpenses;
  onChange: (value: DrawerExpenses) => void;
  disabled: boolean;
  nozzles: readonly {
    nozzleId: string;
    nozzleName: string;
    productName: string;
    unitPrice: number | string | null;
    unit?: string;
    productId?: string | null;
  }[];
}

const LABEL_CLS = 'flex min-w-0 flex-col gap-0.5 text-[12px] font-medium text-ink-muted';

function blankDraft(key: string, mode: ExpenseDraft['mode'] = 'CASH_DRAWER'): ExpenseDraft {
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

export function HandoverExpensesEditor({ value, onChange, disabled, nozzles }: Props) {
  const nextKey = React.useRef(0);
  const [formOpen, setFormOpen] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<ExpenseDraft>(() => blankDraft('draft-init'));

  const needsCategories = formOpen || value.rows.length > 0;
  const needsProducts =
    (formOpen && draft.mode === 'STOCK_OWN_USE') ||
    value.rows.some((row) => row.mode === 'STOCK_OWN_USE');
  const categories = useExpenseCategories({ enabled: needsCategories });
  const products = useProducts({ enabled: needsProducts });

  const heads = categories.data ?? [];
  const headById = new Map(heads.map((c: ExpenseCategory) => [c.id, c.name]));
  const stock = [
    ...nozzles
      .filter((n) => n.productId)
      .map((n) => ({
        id: n.nozzleId,
        fuel: true,
        label: `${n.nozzleName} · ${n.productName}`,
        unit: n.unit ?? 'L',
        price: Number(n.unitPrice),
      })),
    ...(products.data ?? [])
      .filter(
        (p: Product) =>
          p.isActive !== false &&
          p.productType &&
          p.productType !== 'FUEL' &&
          p.stockTracked !== false &&
          (p.inventoryType == null || p.inventoryType === 'ITEM'),
      )
      .map((p: Product) => ({
        id: String(p.id),
        fuel: false,
        label: String(p.name),
        unit: String(p.unit ?? ''),
        price: Number(p.sellingPrice),
      })),
  ];

  const preview = expensePreview(value);
  const sectionTotal = preview.drawerExpenses + preview.ownUse + preview.merchandise;

  const openAdd = () => {
    setEditingKey(null);
    setDraft(blankDraft(`draft-${nextKey.current++}`));
    setFormOpen(true);
  };

  const openEdit = (row: ExpenseDraft) => {
    setEditingKey(row.key);
    const selected = stock.find((s) => s.id === (row.nozzleId ?? row.productId));
    setDraft(
      selected && row.mode === 'STOCK_OWN_USE' ? { ...row, unitPrice: selected.price } : row,
    );
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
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

  const commitDraft = () => {
    if (!draftLine.input) return;
    const nextRows = editingKey
      ? value.rows.map((r) => (r.key === editingKey ? draft : r))
      : [...value.rows, draft];
    onChange({ edited: true, rows: nextRows });
    if (editingKey) {
      closeForm();
    } else {
      setDraft(blankDraft(`draft-${nextKey.current++}`, draft.mode));
    }
  };

  const removeRow = (key: string) => {
    onChange({ edited: true, rows: value.rows.filter((r) => r.key !== key) });
    if (editingKey === key) closeForm();
  };

  const selectedStockId = draft.nozzleId ?? draft.productId ?? '';
  const stagedFuel =
    draft.mode === 'STOCK_OWN_USE' && !draft.nozzleId && draft.productId
      ? products.data?.find(
          (p: Product): p is Product => p.productType === 'FUEL' && p.id === draft.productId,
        )
      : undefined;

  return (
    <section
      aria-label="Expenses & own use"
      className="flex flex-col gap-2 text-[13px] text-ink-default"
    >
      <div className="flex items-center gap-1.5 px-0.5">
        <h2 className="text-[12px] font-semibold uppercase tracking-wide text-ink-muted">
          Expenses &amp; own use
        </h2>
        <span className="text-[12px] text-ink-muted">Drawer cash or internal stock</span>
        {sectionTotal > 0 && (
          <span className="ml-auto font-mono text-[13px] text-ink-strong">
            {formatMoney(sectionTotal)}
          </span>
        )}
      </div>

      {value.rows.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {value.rows.map((row, index) => {
            const line = expenseLine(row);
            const rowAmount = value.edited ? line.amount : (row.acceptedAmount ?? line.amount);
            const headName = headById.get(row.categoryId) ?? 'Expense';
            const stockItem = stock.find((s) => s.id === (row.nozzleId ?? row.productId));
            const detail =
              row.mode === 'CASH_DRAWER'
                ? ['Paid from drawer', row.note.trim()].filter(Boolean).join(' · ')
                : [
                    stockItem?.label ?? (row.nozzleId ? 'Fuel own use' : 'Product own use'),
                    Number(row.quantity) > 0
                      ? formatQuantity(Number(row.quantity), stockItem?.unit ?? '')
                      : null,
                    row.vehicleNumber.trim() || null,
                    row.note.trim() || null,
                  ]
                    .filter(Boolean)
                    .join(' · ');
            return (
              <div
                key={row.key}
                className="flex items-center justify-between gap-2 rounded-card border border-border-soft bg-surface px-3 py-2"
              >
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => openEdit(row)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="truncate font-medium text-ink-strong">{headName}</div>
                  <div className="truncate text-[12px] text-ink-muted">{detail}</div>
                </button>
                <span className="shrink-0 font-mono text-[13px] tabular-nums text-ink-strong">
                  {formatMoney(rowAmount)}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  iconOnly
                  disabled={disabled}
                  aria-label={`Remove expense ${index + 1}`}
                  leftIcon={<Icon name="x" size="xs" />}
                  onClick={() => removeRow(row.key)}
                />
              </div>
            );
          })}
        </div>
      )}

      {value.rows.length === 0 && !formOpen && (
        <p className="text-[12px] text-ink-muted">None this shift.</p>
      )}

      {!formOpen ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="self-start"
          leftIcon={<Icon name="plus" size="xs" />}
          disabled={disabled}
          onClick={openAdd}
        >
          Add expense / own use
        </Button>
      ) : (
        <DataSection
          title="expense categories and products"
          query={draft.mode === 'STOCK_OWN_USE' ? [categories, products] : categories}
          shape="bare"
          placeholderHeight={120}
          enabled
          isEmpty={heads.length === 0}
          empty={<p className="text-[12px] text-ink-muted">No expense categories available.</p>}
        >
          <fieldset
            aria-label={editingKey ? 'Edit expense entry' : 'Add expense entry'}
            disabled={disabled}
            className="flex min-w-0 flex-col gap-3 rounded-input border border-border-soft bg-surface p-3"
          >
            <div className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-ink-muted">Expense mode</span>
              <SegmentedControl
                aria-label="Expense mode"
                stretch
                value={draft.mode}
                onChange={(mode) => updateDraft({ mode })}
                options={[
                  { value: 'CASH_DRAWER', label: 'Cash from drawer' },
                  { value: 'STOCK_OWN_USE', label: 'Fuel / stock own use' },
                ]}
              />
            </div>

            {draft.mode === 'CASH_DRAWER' ? (
              <div className="grid grid-cols-[1.4fr_1fr] gap-2">
                <label className={LABEL_CLS}>
                  Expense category
                  <Select
                    inputSize="sm"
                    value={draft.categoryId}
                    onChange={(e) => updateDraft({ categoryId: e.target.value })}
                  >
                    <option value="">Choose a category</option>
                    {heads.map((c: ExpenseCategory) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className={LABEL_CLS}>
                  Amount (₹)
                  <Input
                    inputSize="sm"
                    inputMode="decimal"
                    placeholder="0"
                    className="text-right font-mono tabular-nums"
                    value={draft.amount}
                    onChange={(e) => updateDraft({ amount: e.target.value })}
                  />
                </label>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <label className={LABEL_CLS}>
                    Expense category
                    <Select
                      inputSize="sm"
                      value={draft.categoryId}
                      onChange={(e) => updateDraft({ categoryId: e.target.value })}
                    >
                      <option value="">Choose a category</option>
                      {heads.map((c: ExpenseCategory) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className={LABEL_CLS}>
                    Fuel or product
                    <Select
                      inputSize="sm"
                      value={selectedStockId}
                      onChange={(e) => {
                        const item = stock.find((s) => s.id === e.target.value);
                        updateDraft({
                          nozzleId: item?.fuel ? item.id : undefined,
                          productId: item?.fuel ? undefined : item?.id,
                          unitPrice: item?.price ?? 0,
                        });
                      }}
                    >
                      <option value="">Choose a nozzle or product</option>
                      {stagedFuel && (
                        <option value={draft.productId}>
                          {stagedFuel.name} · {formatMoney(draft.unitPrice)}/
                          {stagedFuel.unit ?? 'L'}
                        </option>
                      )}
                      {stock.map((s) => (
                        <option key={s.id} value={s.id} disabled={!(s.price > 0)}>
                          {s.label} · {formatMoney(s.price)}
                          {s.unit && `/${s.unit}`}
                        </option>
                      ))}
                    </Select>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className={LABEL_CLS}>
                    Quantity
                    <Input
                      inputSize="sm"
                      aria-label="Quantity for own use"
                      inputMode="decimal"
                      placeholder="0"
                      className="text-right font-mono tabular-nums"
                      value={draft.quantity}
                      onChange={(e) => updateDraft({ quantity: e.target.value })}
                    />
                  </label>
                  <div className={LABEL_CLS}>
                    <span>Amount (₹)</span>
                    <output className="flex h-7 items-center justify-end rounded-input border border-dashed border-border-soft bg-surface-subtle px-2.5 font-mono text-[13px] tabular-nums text-ink-strong">
                      {formatMoney(draftLine.amount)}
                    </output>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className={LABEL_CLS}>
                    Vehicle no. (optional)
                    <Input
                      inputSize="sm"
                      maxLength={40}
                      placeholder="e.g. KL01AB1234"
                      value={draft.vehicleNumber}
                      onChange={(e) => updateDraft({ vehicleNumber: e.target.value })}
                    />
                  </label>
                  <label className={LABEL_CLS}>
                    Note (optional)
                    <Input
                      inputSize="sm"
                      maxLength={255}
                      placeholder="Optional remarks"
                      value={draft.note}
                      onChange={(e) => updateDraft({ note: e.target.value })}
                    />
                  </label>
                </div>
              </>
            )}

            {draft.mode === 'CASH_DRAWER' && (
              <label className={LABEL_CLS}>
                Note (optional)
                <Input
                  inputSize="sm"
                  maxLength={255}
                  placeholder="e.g. tea, driver batta, urgent repair"
                  value={draft.note}
                  onChange={(e) => updateDraft({ note: e.target.value })}
                />
              </label>
            )}

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                leftIcon={editingKey ? undefined : <Icon name="plus" size="xs" />}
                disabled={disabled || !draftLine.input}
                onClick={commitDraft}
              >
                {editingKey ? 'Save entry' : 'Add entry'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={disabled}
                onClick={closeForm}
              >
                Done
              </Button>
            </div>
          </fieldset>
        </DataSection>
      )}
    </section>
  );
}
