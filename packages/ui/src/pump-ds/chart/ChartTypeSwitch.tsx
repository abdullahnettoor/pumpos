import React from 'react';
import { SegmentedControl } from '../segmented/index.js';
import type { ChartType } from './useChartType.js';

export type { ChartType, ChartTypeControlProps } from './useChartType.js';

const CHART_TYPE_OPTIONS: ReadonlyArray<{ value: ChartType; label: string }> = [
  { value: 'line', label: 'Line' },
  { value: 'bar', label: 'Bar' },
];

export interface ChartTypeSwitchProps {
  value: ChartType;
  onChange: (value: ChartType) => void;
  'aria-label'?: string;
}

export const ChartTypeSwitch: React.FC<ChartTypeSwitchProps> = ({
  value,
  onChange,
  'aria-label': ariaLabel = 'Chart type',
}) => (
  <div className="mb-2 flex justify-end">
    <SegmentedControl
      size="sm"
      aria-label={ariaLabel}
      options={CHART_TYPE_OPTIONS}
      value={value}
      onChange={onChange}
    />
  </div>
);
