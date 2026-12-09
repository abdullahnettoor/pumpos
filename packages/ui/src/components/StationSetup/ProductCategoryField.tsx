import React, { useId, useMemo } from 'react';
import {
  FUEL_CATEGORY,
  PRODUCT_CATEGORY_SUGGESTIONS,
  distinctCategories,
  isReservedProductCategory,
} from '@pump/shared';
import { Field, TextInput } from '../primitives/Field.js';

export interface ProductCategoryFieldProps {
  value: string;
  onChange: (value: string) => void;
  categories: readonly string[];
  /** Tank fuels always report as Fuel; the field shows that and locks. */
  isFuel?: boolean;
}

export const ProductCategoryField: React.FC<ProductCategoryFieldProps> = ({
  value,
  onChange,
  categories,
  isFuel = false,
}) => {
  const inputId = useId();
  const datalistId = useId();
  // The organization's own categories first-class, starting suggestions
  // filled in; one spelling each, never the reserved Fuel (#727).
  const options = useMemo(
    () =>
      distinctCategories(
        [...categories, ...PRODUCT_CATEGORY_SUGGESTIONS].map((category) => ({ category })),
      ).filter((c) => !isReservedProductCategory(c)),
    [categories],
  );

  if (isFuel) {
    return (
      <Field label="Category" htmlFor={inputId} hint="Tank fuels always report as Fuel.">
        <TextInput id={inputId} type="text" value={FUEL_CATEGORY} disabled readOnly />
      </Field>
    );
  }

  const reserved = isReservedProductCategory(value);
  return (
    <Field
      label="Category"
      htmlFor={inputId}
      error={
        reserved ? `"${FUEL_CATEGORY}" is kept for tank fuels; pick another category.` : undefined
      }
    >
      <TextInput
        id={inputId}
        type="text"
        list={datalistId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={100}
        placeholder="e.g. Engine oil, AdBlue, Accessories"
      />
      <datalist id={datalistId}>
        {options.map((cat) => (
          <option key={cat} value={cat} />
        ))}
      </datalist>
    </Field>
  );
};
