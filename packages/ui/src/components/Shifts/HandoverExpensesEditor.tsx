import React from 'react';
import type { ExpenseCategory, Product } from '@pump/shared';
import { Button, DataSection, Input, Select } from '../../pump-ds/index.js';
import { useExpenseCategories, useProducts } from '../../query/hooks.js';
import { formatMoney } from '../../utils/format.js';
import { expenseLine, type DrawerExpenses, type ExpenseDraft } from './handoverExpenses.js';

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

export function HandoverExpensesEditor(props: Props) {
  const { value, onChange, disabled } = props;
  const nextKey = React.useRef(0);
  const add = () =>
    onChange({
      edited: true,
      rows: [
        ...value.rows,
        {
          key: `draft-${nextKey.current++}`,
          mode: 'CASH_DRAWER',
          categoryId: '',
          amount: '',
          quantity: '',
          unitPrice: 0,
          vehicleNumber: '',
          note: '',
        },
      ],
    });
  return (
    <section
      aria-label="Expenses & own use"
      className="flex flex-col gap-2 text-[13px] text-ink-default"
    >
      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-ink-muted">
        Expenses &amp; own use
      </h3>
      {value.rows.length > 0 && <ExpenseRows {...props} />}
      <Button
        type="button"
        variant="outline"
        className="self-start"
        disabled={disabled}
        onClick={add}
      >
        + Add expense / own use
      </Button>
    </section>
  );
}

const LABEL_CLS = 'flex flex-col gap-1 text-[12px] font-medium text-ink-muted';

function ExpenseRows({ value, onChange, disabled, nozzles }: Props) {
  const categories = useExpenseCategories();
  const hasStockRow = value.rows.some((row) => row.mode === 'STOCK_OWN_USE');
  const products = useProducts({ enabled: hasStockRow });
  const heads = categories.data ?? [];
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
  // A replacement revalues every stock line, even when only its note changed.
  const replace = (rows: ExpenseDraft[]) =>
    onChange({
      edited: true,
      rows: rows.map((row) => {
        if (row.mode === 'CASH_DRAWER') return row;
        const selected = stock.find((s) => s.id === (row.nozzleId ?? row.productId));
        return selected ? { ...row, unitPrice: selected.price } : row;
      }),
    });
  const rows = value.rows.map((row, index) => {
    const change = (patch: Partial<ExpenseDraft>) =>
      replace(value.rows.map((r) => (r === row ? { ...r, ...patch } : r)));
    const line = expenseLine(row);
    const selected = row.nozzleId ?? row.productId ?? '';
    const stagedFuel =
      row.mode === 'STOCK_OWN_USE' && !row.nozzleId && row.productId
        ? products.data?.find(
            (p: Product): p is Product => p.productType === 'FUEL' && p.id === row.productId,
          )
        : undefined;
    return (
      <fieldset
        key={row.key}
        aria-label={`Expense ${index + 1}`}
        disabled={disabled}
        className="grid min-w-0 gap-2 rounded-card border border-border-soft bg-surface p-3"
      >
        <div className="flex items-center justify-between">
          <span className="font-medium text-ink-strong">Entry {index + 1}</span>
          <Button
            type="button"
            variant="ghost"
            aria-label={`Remove expense ${index + 1}`}
            onClick={() => replace(value.rows.filter((r) => r !== row))}
          >
            Remove
          </Button>
        </div>
        <label className={LABEL_CLS}>
          Expense mode
          <Select
            value={row.mode}
            onChange={(e) =>
              change({ mode: e.target.value === 'CASH_DRAWER' ? 'CASH_DRAWER' : 'STOCK_OWN_USE' })
            }
          >
            <option value="CASH_DRAWER">Paid in cash from drawer</option>
            <option value="STOCK_OWN_USE">Fuel / stock for own use</option>
          </Select>
        </label>
        <label className={LABEL_CLS}>
          Expense category
          <Select value={row.categoryId} onChange={(e) => change({ categoryId: e.target.value })}>
            <option value="">Choose a category</option>
            {heads.map((c: ExpenseCategory) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
        {row.mode === 'CASH_DRAWER' ? (
          <label className={LABEL_CLS}>
            Amount (₹)
            <Input
              inputMode="decimal"
              className="text-right font-mono tabular-nums"
              value={row.amount}
              onChange={(e) => change({ amount: e.target.value })}
            />
          </label>
        ) : (
          <>
            <label className={LABEL_CLS}>
              Fuel or product
              <Select
                value={selected}
                onChange={(e) => {
                  const item = stock.find((s) => s.id === e.target.value);
                  change({
                    nozzleId: item?.fuel ? item.id : undefined,
                    productId: item?.fuel ? undefined : item?.id,
                    unitPrice: 0,
                  });
                }}
              >
                <option value="">Choose a nozzle or product</option>
                {stagedFuel && (
                  <option value={row.productId}>
                    {stagedFuel.name} · {formatMoney(row.unitPrice)}/{stagedFuel.unit ?? 'L'}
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
            <div className="grid grid-cols-2 items-end gap-2">
              <label className={LABEL_CLS}>
                Quantity
                <Input
                  aria-label="Quantity for own use"
                  inputMode="decimal"
                  className="text-right font-mono tabular-nums"
                  value={row.quantity}
                  onChange={(e) => change({ quantity: e.target.value })}
                />
              </label>
              <output className="py-2 text-right font-mono tabular-nums text-ink-default">
                {formatMoney(line.amount)}
              </output>
            </div>
            <label className={LABEL_CLS}>
              Vehicle no. (optional)
              <Input
                maxLength={40}
                value={row.vehicleNumber}
                onChange={(e) => change({ vehicleNumber: e.target.value })}
              />
            </label>
          </>
        )}
        <label className={LABEL_CLS}>
          Note (optional)
          <Input
            maxLength={255}
            value={row.note}
            onChange={(e) => change({ note: e.target.value })}
          />
        </label>
        {value.edited && !line.input && (
          <p className="text-[12px] text-danger-fg">
            {!row.categoryId
              ? 'Choose an expense category.'
              : row.mode === 'CASH_DRAWER'
                ? 'Enter a positive amount with up to 2 decimals.'
                : !selected
                  ? 'Choose a nozzle or product.'
                  : 'Enter a positive quantity with up to 3 decimals.'}
          </p>
        )}
      </fieldset>
    );
  });
  return (
    <DataSection
      title="expense categories"
      query={categories}
      placeholderHeight={56}
      isEmpty={heads.length === 0}
      empty={<p>No expense categories available.</p>}
    >
      {hasStockRow ? (
        <DataSection title="products" query={products} placeholderHeight={56}>
          {rows}
        </DataSection>
      ) : (
        rows
      )}
    </DataSection>
  );
}
