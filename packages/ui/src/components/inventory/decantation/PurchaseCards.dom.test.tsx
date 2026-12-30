/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import type { LinkablePurchase } from '@pump/shared';
import { renderWithProviders } from '../../../test/renderWithProviders.js';
import { PurchaseCards } from './PurchaseCards.js';

const purchase = (over: Partial<LinkablePurchase>): LinkablePurchase => ({
  purchaseId: 'p-1',
  documentNumber: 'PUR-001',
  invoiceNumber: 'INV-001',
  supplierName: 'Indian Oil Corporation',
  entryDate: '2026-12-30',
  invoiceQty: 1000,
  invoiceDensity: null,
  linkedDecantationCount: 0,
  awaitingDecantation: true,
  ...over,
});

afterEach(() => cleanup());

describe('PurchaseCards', () => {
  it('shows awaiting invoices by default and hides already-linked ones behind a toggle', () => {
    const onSelect = vi.fn();
    renderWithProviders(
      <PurchaseCards
        purchases={[
          purchase({
            purchaseId: 'p-await',
            invoiceNumber: 'JSK-82243',
            awaitingDecantation: true,
          }),
          purchase({
            purchaseId: 'p-old-1',
            invoiceNumber: 'IOC-1',
            awaitingDecantation: false,
            linkedDecantationCount: 1,
          }),
          purchase({
            purchaseId: 'p-old-2',
            invoiceNumber: 'IOC-2',
            awaitingDecantation: false,
            linkedDecantationCount: 1,
          }),
        ]}
        selectedId=""
        onSelect={onSelect}
      />,
    );

    expect(screen.getByText('JSK-82243')).toBeTruthy();
    expect(screen.queryByText('IOC-1')).toBeNull();
    expect(screen.queryByText('IOC-2')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show 2 already-linked invoices' }));
    expect(screen.getByText('IOC-1')).toBeTruthy();
    expect(screen.getByText('IOC-2')).toBeTruthy();

    fireEvent.click(screen.getByText('IOC-1'));
    expect(onSelect).toHaveBeenCalledWith('p-old-1');
  });

  it('keeps an already-linked invoice visible when it is currently selected', () => {
    renderWithProviders(
      <PurchaseCards
        purchases={[
          purchase({
            purchaseId: 'p-selected',
            invoiceNumber: 'IOC-SEL',
            awaitingDecantation: false,
            linkedDecantationCount: 1,
          }),
          purchase({
            purchaseId: 'p-other',
            invoiceNumber: 'IOC-OTHER',
            awaitingDecantation: false,
            linkedDecantationCount: 1,
          }),
        ]}
        selectedId="p-selected"
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getByText('IOC-SEL')).toBeTruthy();
    expect(screen.queryByText('IOC-OTHER')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show 1 already-linked invoice' })).toBeTruthy();
  });
});
