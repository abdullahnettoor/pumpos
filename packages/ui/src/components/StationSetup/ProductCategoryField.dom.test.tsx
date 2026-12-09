/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { ProductCategoryField } from './ProductCategoryField.js';

describe('ProductCategoryField', () => {
  afterEach(cleanup);

  it('associates the Category label with the text input via htmlFor and id', () => {
    render(
      <ProductCategoryField value="" onChange={vi.fn()} categories={['Engine Oil', 'Coolant']} />,
    );
    const input = screen.getByLabelText('Category');
    expect(input).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Category' })).toBe(input);
    expect(input.getAttribute('list')).toBeTruthy();
    expect(input.id).toBeTruthy();
  });
});

describe('ProductCategoryField categories (#727)', () => {
  afterEach(cleanup);

  const options = (c: HTMLElement) =>
    [...c.querySelectorAll('datalist option')].map((o) => o.getAttribute('value'));

  it('suggests defaults next to the organization list, one spelling each, never Fuel', () => {
    const { container } = render(
      <ProductCategoryField
        value=""
        onChange={vi.fn()}
        categories={['engine oil', 'Fuel', 'Belts']}
      />,
    );
    const list = options(container);
    expect(list).toContain('AdBlue');
    expect(list).toContain('Belts');
    expect(list.filter((v) => v?.toLowerCase() === 'engine oil')).toHaveLength(1);
    expect(list).not.toContain('Fuel');
  });

  it('locks a tank fuel to Fuel', () => {
    render(<ProductCategoryField value="" onChange={vi.fn()} categories={[]} isFuel />);
    const input = screen.getByLabelText('Category') as HTMLInputElement;
    expect(input.value).toBe('Fuel');
    expect(input.disabled).toBe(true);
  });

  it('flags Fuel typed on another product', () => {
    render(<ProductCategoryField value="fuel" onChange={vi.fn()} categories={[]} />);
    expect(screen.getByText(/kept for tank fuels/)).toBeTruthy();
  });
});
