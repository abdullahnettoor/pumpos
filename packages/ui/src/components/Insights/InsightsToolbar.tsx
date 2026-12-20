import React from 'react';
import type {
  InsightsComparisonMode,
  InsightsDateRange,
  InsightsRangePreset,
  ProductType,
} from '@pump/shared';
import {
  Chip,
  DatePickerButton,
  SegmentedControl,
  Select,
  StatusChip,
} from '../../pump-ds/index.js';
import { Switch } from '../primitives/Toggle.js';
import { formatDateSpan } from '../../utils/format.js';
import {
  INSIGHTS_CATEGORY_OPTIONS,
  INSIGHTS_COMPARISON_OPTIONS,
  INSIGHTS_PRESET_OPTIONS,
  type InsightsFilterSelection,
} from './insightsUtils.js';

export interface ProductOption {
  id: string;
  name: string;
  productCode?: string | null;
}

export interface InsightsToolbarProps {
  referenceDate: string;
  preset: InsightsRangePreset;
  onPresetChange: (preset: InsightsRangePreset) => void;
  range: InsightsDateRange;
  onCustomRangeChange: (next: InsightsDateRange) => void;
  comparisonMode: InsightsComparisonMode;
  onComparisonModeChange: (mode: InsightsComparisonMode) => void;
  compareRange: InsightsDateRange;
  onCustomCompareRangeChange: (next: InsightsDateRange) => void;
  products: readonly ProductOption[];
  filter: InsightsFilterSelection;
  onFilterChange: (next: InsightsFilterSelection) => void;
  includeDrafts: boolean;
  onIncludeDraftsChange: (include: boolean) => void;
  closedDays?: number;
  draftDays?: number;
}

/**
 * Shared control bar for the Insights page (#832):
 * - Range preset Select (5 options) + DatePickerButton pair for Custom
 * - Comparison SegmentedControl (3 options) + DatePickerButton pair for Custom
 * - Optional Product / Category filter Select with removable active Chip
 * - Closed-days indicator + Include open (draft) days toggle
 */
export const InsightsToolbar: React.FC<InsightsToolbarProps> = ({
  referenceDate,
  preset,
  onPresetChange,
  range,
  onCustomRangeChange,
  comparisonMode,
  onComparisonModeChange,
  compareRange,
  onCustomCompareRangeChange,
  products,
  filter,
  onFilterChange,
  includeDrafts,
  onIncludeDraftsChange,
  closedDays,
  draftDays = 0,
}) => {
  const filterValue = filter.productId
    ? `product:${filter.productId}`
    : filter.category
      ? `category:${filter.category}`
      : '';

  const handleFilterSelect = (raw: string) => {
    if (!raw) {
      onFilterChange({});
      return;
    }
    if (raw.startsWith('category:')) {
      const category = raw.slice('category:'.length) as ProductType;
      const opt = INSIGHTS_CATEGORY_OPTIONS.find((c) => c.value === category);
      onFilterChange({ category, label: opt?.label ?? category });
      return;
    }
    if (raw.startsWith('product:')) {
      const productId = raw.slice('product:'.length);
      const opt = products.find((p) => p.id === productId);
      onFilterChange({ productId, label: opt?.name ?? productId });
    }
  };

  return (
    <div className="flex w-full flex-col gap-2" data-testid="insights-toolbar">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label="Date range preset"
          inputSize="sm"
          value={preset}
          onChange={(e) => onPresetChange(e.target.value as InsightsRangePreset)}
          className="w-auto min-w-[140px]"
        >
          {INSIGHTS_PRESET_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </Select>

        {preset === 'custom' && (
          <div className="flex items-center gap-1.5" data-testid="custom-range-pickers">
            <DatePickerButton
              aria-label="Range start date"
              value={range.from}
              max={referenceDate}
              onChange={(from) =>
                onCustomRangeChange({
                  from,
                  to: from > range.to ? from : range.to,
                })
              }
            />
            <span className="text-[12px] text-ink-muted">to</span>
            <DatePickerButton
              aria-label="Range end date"
              value={range.to}
              min={range.from}
              max={referenceDate}
              onChange={(to) =>
                onCustomRangeChange({
                  from: to < range.from ? to : range.from,
                  to,
                })
              }
            />
          </div>
        )}

        <SegmentedControl
          aria-label="Comparison period"
          options={INSIGHTS_COMPARISON_OPTIONS}
          value={comparisonMode}
          onChange={onComparisonModeChange}
        />

        {comparisonMode === 'custom' && (
          <div className="flex items-center gap-1.5" data-testid="custom-compare-pickers">
            <DatePickerButton
              aria-label="Comparison start date"
              value={compareRange.from}
              max={referenceDate}
              onChange={(from) =>
                onCustomCompareRangeChange({
                  from,
                  to: from > compareRange.to ? from : compareRange.to,
                })
              }
            />
            <span className="text-[12px] text-ink-muted">to</span>
            <DatePickerButton
              aria-label="Comparison end date"
              value={compareRange.to}
              min={compareRange.from}
              max={referenceDate}
              onChange={(to) =>
                onCustomCompareRangeChange({
                  from: to < compareRange.from ? to : compareRange.from,
                  to,
                })
              }
            />
          </div>
        )}

        <Select
          aria-label="Filter by product or category"
          inputSize="sm"
          value={filterValue}
          onChange={(e) => handleFilterSelect(e.target.value)}
          className="w-auto min-w-[170px]"
        >
          <option value="">All products &amp; categories</option>
          <optgroup label="Categories">
            {INSIGHTS_CATEGORY_OPTIONS.map((cat) => (
              <option key={cat.value} value={`category:${cat.value}`}>
                {cat.label}
              </option>
            ))}
          </optgroup>
          {products.length > 0 && (
            <optgroup label="Products">
              {products.map((p) => (
                <option key={p.id} value={`product:${p.id}`}>
                  {p.productCode ? `${p.name} (${p.productCode})` : p.name}
                </option>
              ))}
            </optgroup>
          )}
        </Select>

        <div className="ml-auto flex items-center gap-3">
          <Switch
            id="insights-include-drafts"
            checked={includeDrafts}
            onChange={(e) => onIncludeDraftsChange(e.target.checked)}
            label="Include open days"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-muted">
        <span className="tabular-nums" data-testid="insights-range-summary">
          {formatDateSpan(range.from, range.to, { referenceDate })} vs{' '}
          {formatDateSpan(compareRange.from, compareRange.to, { referenceDate })}
        </span>

        <Chip tone="neutral" variant="soft" size="xs" data-testid="insights-closed-days-chip">
          {closedDays != null
            ? `${closedDays} closed ${closedDays === 1 ? 'day' : 'days'}`
            : 'Closed days only'}
        </Chip>

        {draftDays > 0 && (
          <StatusChip
            status="day-draft"
            size="xs"
            data-testid="insights-draft-badge"
            label={`${draftDays} draft ${draftDays === 1 ? 'day' : 'days'} included`}
          />
        )}

        {(filter.productId || filter.category) && (
          <Chip
            tone="brand"
            variant="soft"
            size="xs"
            data-testid="insights-active-filter-chip"
            onRemove={() => onFilterChange({})}
            removeLabel="Clear product or category filter"
          >
            {filter.productId ? 'Product' : 'Category'}:{' '}
            {filter.label ?? filter.category ?? filter.productId}
          </Chip>
        )}
      </div>
    </div>
  );
};
