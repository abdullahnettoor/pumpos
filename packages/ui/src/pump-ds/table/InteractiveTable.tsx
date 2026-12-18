import React, { useMemo } from 'react';
import type { CellContext, ColumnDef, HeaderContext, RowData } from '@tanstack/react-table';
import { DataTable, type DataTableProps } from '../../components/primitives/DataTable.js';
import {
  columnClass,
  headerClass,
  renderCell,
  sortValue,
  totalCells,
  type TableColumn,
  type TotalRow,
} from './columns.js';

declare module '@tanstack/react-table' {
  interface ColumnMeta<TData extends RowData, TValue> {
    /** Source `TableColumn` read by the stable `TableCell` renderer. */
    tableColumn?: TableColumn<TData>;
    /** Pre-computed total cell read by the stable `TableFooter` renderer. */
    tableFooter?: React.ReactNode;
  }
}

export interface InteractiveTableProps<T> extends Omit<
  DataTableProps<T>,
  'columns' | 'data' | 'getRowId' | 'initialSorting'
> {
  columns: TableColumn<T>[];
  /** `undefined` while the query has no data yet. */
  rows: T[] | undefined;
  rowKey: (row: T, index: number) => string;
  /** A closing row; see `TotalRow`. */
  totalRow?: TotalRow;
}

/**
 * Stable component references for TanStack Table's `flexRender`.
 *
 * `flexRender` mounts function `cell` / `footer` renderers via
 * `React.createElement(fn, ctx)`. Creating a fresh closure per column inside
 * `toColumnDefs` gives React a new component type whenever `columns`, `rows`,
 * or `totalRow` changes — unmounting and remounting every cell (and dropping
 * focus from any `<input>` inside a cell on every keystroke).
 */
function TableCell<T>({ cell, row }: CellContext<T, unknown>) {
  const col = cell.column.columnDef.meta?.tableColumn;
  return col ? renderCell(col, row.original, 'interactive') : null;
}

function TableFooter<T>({ header }: HeaderContext<T, unknown>) {
  return header.column.columnDef.meta?.tableFooter ?? null;
}

function toColumnDefs<T>(
  columns: TableColumn<T>[],
  totals: React.ReactNode[] | null,
): ColumnDef<T, unknown>[] {
  return columns.map((col, i) => ({
    id: col.id,
    header: col.header,
    accessorFn: (row: T) => sortValue(col, row),
    cell: TableCell,
    footer: totals ? TableFooter : undefined,
    enableSorting: col.sortable !== false,
    sortDescFirst: false,
    sortUndefined: 'last',
    meta: {
      className: columnClass(col),
      headerClassName: headerClass(col),
      width: col.width,
      tableColumn: col,
      tableFooter: totals ? totals[i] : undefined,
    },
  }));
}

/**
 * InteractiveTable — the working table of a screen: sortable headers, row
 * click to open a drawer, loading / error / empty from the Data Section. It
 * takes the same `TableColumn` definitions as `StatementTable`, so a list and
 * its printed statement cannot disagree on how a figure reads.
 */
export function InteractiveTable<T>({
  columns,
  rows,
  rowKey,
  totalRow,
  ...rest
}: InteractiveTableProps<T>) {
  // Callers memoise `columns` and `rows`; the defs follow them, not every render.
  const columnDefs = useMemo(() => {
    const totals = rows && rows.length > 0 ? totalCells(columns, rows, totalRow) : null;
    return toColumnDefs(columns, totals);
  }, [columns, rows, totalRow]);
  return <DataTable<T> {...rest} columns={columnDefs} data={rows} getRowId={rowKey} />;
}
