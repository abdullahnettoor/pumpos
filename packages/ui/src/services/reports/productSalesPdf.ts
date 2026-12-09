import React from 'react';
import type { ProductSalesReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { paperFromStation } from './reportConfig.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';
import type { ProductSalesFilterLabels } from './productSalesDoc.js';

/** `Product_Wise_Sales_2026-10-01_2026-10-31` (`.pdf` is added on save). */
export const productSalesFileName = (report: Pick<ProductSalesReport, 'from' | 'to'>): string =>
  `Product_Wise_Sales_${report.from}_${report.to}`;

/**
 * Product-wise Sales PDF, saved or printed through the pluggable PDF route.
 * Imports `@react-pdf/renderer` lazily so it stays out of the main bundle.
 */
export async function generateProductSalesPdf(
  station: { name?: string; settings?: unknown } | null,
  report: ProductSalesReport,
  filterLabels?: ProductSalesFilterLabels,
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./productSalesDoc.js');
  await outputReactPdf(
    React.createElement(doc.ProductSalesDoc, {
      report,
      filterLabels,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        paper: paperFromStation(station),
        showLogo: showLogoFromStation(station),
        generatedAt: report.generatedAt,
      },
    }),
    productSalesFileName(report),
    output,
  );
}
