import React, { useState } from 'react';
import type { ExpenseCategory, Product } from '@pump/shared';
import {
  Button,
  DataSection,
  Icon,
  Input,
  SectionHeader,
  SegmentedControl,
  Select,
} from '../../pump-ds/index.js';
import { useExpenseCategories, useProducts } from '../../query/hooks.js';
import { formatMoney } from '../../utils/format.js';
import {
  blankExpenseDraft,
  buildOwnUseStockOptions,
  expenseDraftHint,
  expenseLine,
  expensePreview,
  formatExpenseDetail,
  type DrawerExpenses,
  type ExpenseDraft,
  type OwnUseNozzleOption,
} from './handoverExpenses.js';

interface Props {
  value: DrawerExpenses;
  onChange: (value: DrawerExpenses) => void;
  disabled: boolean;
  nozzles: readonly OwnUseNozzleOption[];
}

const LABEL_CLS = 'flex min-w-0 flex-col gap-0.5 text-[12px] font-medium text-ink-muted';

/** Compact neutral ghost "+ Add …" trigger for HandoverDrawer section headers. */
export function HandoverAddButton({
  label = 'Add',
  ariaLabel,
  disabled,
  onClick,
}: {
  label?: string;
  ariaLabel?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      leftIcon={<Icon name="plus" size="xs" />}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}

export function HandoverExpensesEditor({ value, onChange, disabled, nozzles }: Props) {
  const nextKey = React.useRef(0);
  const [formOpen, setFormOpen] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<ExpenseDraft>(() => blankExpenseDraft('draft-init'));

  const needsCategories = formOpen || value.rows.length > 0;
  const needsProducts =
    (formOpen && draft.mode === 'STOCK_OWN_USE') ||
    value.rows.some((row) => row.mode === 'STOCK_OWN_USE');
  const categories = useExpenseCategories({ enabled: needsCategories });
  const products = useProducts({ enabled: needsProducts });

  const heads = categories.data ?? [];
  const headById = new Map(heads.map((c: ExpenseCategory) => [c.id, c.name]));
  const stock = buildOwnUseStockOptions(nozzles, products.data);

  const preview = expensePreview(value);
  const sectionTotal = preview.drawerExpenses + preview.ownUse + preview.merchandise;

  const openAdd = () => {
    setEditingKey(null);
    setDraft(blankExpenseDraft(`draft-${nextKey.current++}`));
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
  const hint = expenseDraftHint(draft);

  const commitDraft = () => {
    if (!draftLine.input) return;
    const nextRows = editingKey
      ? value.rows.map((r) => (r.key === editingKey ? draft : r))
      : [...value.rows, draft];
    onChange({ edited: true, rows: nextRows });
    if (editingKey) {
      closeForm();
    } else {
      setDraft(blankExpenseDraft(`draft-${nextKey.current++}`, draft.mode));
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
      <SectionHeader
        title="Expenses & own use"
        subtitle="Drawer cash or internal stock"
        trailing={
          <>
            {sectionTotal > 0 && (
              <span className="font-mono text-[13px] tabular-nums text-ink-strong">
                {formatMoney(sectionTotal)}
              </span>
            )}
            {!formOpen && (
              <HandoverAddButton
                ariaLabel="Add expense / own use"
                disabled={disabled}
                onClick={openAdd}
              />
            )}
          </>
        }
      />

      {value.rows.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {value.rows.map((row, index) => {
            const line = expenseLine(row);
            const rowAmount = value.edited ? line.amount : (row.acceptedAmount ?? line.amount);
            const headName = headById.get(row.categoryId) ?? 'Expense';
            const detail = formatExpenseDetail(row, stock);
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

      {formOpen && (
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
            <div className="flex items-center justify-between gap-2 rounded-card border border-border-soft bg-surface p-3">
              <p className="text-[12px] text-ink-muted">No expense categories available.</p>
              <Button type="button" variant="secondary" size="sm" onClick={closeForm}>
                Done
              </Button>
            </div>
          }
        >
          <fieldset
            aria-label={editingKey ? 'Edit expense entry' : 'Add expense entry'}
            disabled={disabled}
            className="flex min-w-0 flex-col gap-3 rounded-card border border-border-soft bg-surface p-3"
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
                    <output className="flex h-7 items-center justify-end rounded-input border border-dashed border-border-strong bg-surface-alt px-2.5 font-mono text-[13px] tabular-nums text-ink-strong">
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

            {hint && <p className="text-[12px] text-danger-fg">{hint}</p>}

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
