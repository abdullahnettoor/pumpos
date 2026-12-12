import React from 'react';
import type { ProductPurchasesReport } from '@pump/shared';
import { outputReactPdf, type PdfOutput } from '../exportPdf.js';
import { paperFromStation } from './reportConfig.js';
import { letterheadFromStation, showLogoFromStation } from './letterhead.js';

export const productPurchasesFileName = (_report: Pick<ProductPurchasesReport, 'lines'>): string =>
  'Product_Wise_Purchases';

export async function generateProductPurchasesPdf(
  station: { name?: string; settings?: unknown } | null,
  report: ProductPurchasesReport,
  output: PdfOutput = 'save',
): Promise<void> {
  const doc = await import('./productPurchaseDoc.js');
  await outputReactPdf(
    React.createElement(doc.ProductPurchaseDoc, {
      data: report,
      ctx: {
        stationName: station?.name,
        letterhead: letterheadFromStation(station),
        paper: paperFromStation(station),
        showLogo: showLogoFromStation(station),
        generatedAt: new Date().toISOString(),
      },
    }),
    productPurchasesFileName(report),
    output,
  );
}
