import type { ProductPurchaseLine } from '@pump/shared';

export type { ProductPurchaseLine } from '@pump/shared';

export interface ProductPurchasesSource {
  lines: ProductPurchaseLine[];
}
export interface ProductPurchasesReadQuery {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
  supplierId?: string;
  productId?: string;
}
export interface ProductPurchasesReader {
  read(query: ProductPurchasesReadQuery): Promise<ProductPurchasesSource>;
}
