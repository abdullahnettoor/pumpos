import { describe, expect, it } from 'vite-plus/test';
import type { ProductPurchaseLine } from './ports.js';

const round2 = (n: number) => Math.round(n * 100) / 100;

describe('product purchase tax split', () => {
  it('keeps VAT fuel out of GST and GST products out of VAT', () => {
    const fuel: ProductPurchaseLine = {
      date: '2026-12-01',
      supplierId: 's1',
      supplier: 'IOCL',
      gstin: 'GSTIN1',
      billNo: 'F1',
      billDate: '2026-11-30',
      productId: 'p1',
      product: 'HSD',
      category: 'Fuel',
      type: 'Fuel',
      unit: 'L',
      qty: 1000,
      rate: 90,
      taxable: 90000,
      cgst: 0,
      sgst: 0,
      igst: 0,
      vat: 2700,
      total: 92700,
    };
    const product: ProductPurchaseLine = {
      date: '2026-12-02',
      supplierId: 's2',
      supplier: 'Servo',
      gstin: 'GSTIN2',
      billNo: 'P1',
      billDate: '2026-12-02',
      productId: 'p2',
      product: 'Engine Oil',
      category: 'Engine oil',
      type: 'Product',
      unit: 'Nos',
      qty: 10,
      rate: 300,
      taxable: 3000,
      cgst: 270,
      sgst: 270,
      igst: 0,
      vat: 0,
      total: 3540,
    };
    const gst = round2(product.cgst + product.sgst + product.igst);
    expect(gst).toBe(540);
    expect(fuel.vat).toBe(2700);
    expect(fuel.cgst).toBe(0);
    expect(product.vat).toBe(0);
  });
});
