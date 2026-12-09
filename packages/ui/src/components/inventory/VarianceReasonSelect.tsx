import React from 'react';
import { VARIANCE_REASONS, type VarianceReason } from '@pump/shared';
import { Select, type SelectProps } from '../../pump-ds/index.js';

export interface VarianceReasonSelectProps extends Omit<
  SelectProps,
  'value' | 'onChange' | 'children'
> {
  value: VarianceReason | '';
  onValueChange: (value: VarianceReason | '') => void;
  placeholder?: string;
}

/** Shared fixed-list variance reason select (#728). */
export const VarianceReasonSelect: React.FC<VarianceReasonSelectProps> = ({
  value,
  onValueChange,
  placeholder = 'Select a reason',
  ...rest
}) => (
  <Select
    {...rest}
    value={value}
    onChange={(e) => onValueChange(e.target.value as VarianceReason | '')}
  >
    <option value="">{placeholder}</option>
    {VARIANCE_REASONS.map((r) => (
      <option key={r} value={r}>
        {r}
      </option>
    ))}
  </Select>
);
