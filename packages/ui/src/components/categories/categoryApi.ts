import type { HeadNature } from '@pump/shared';
import { CloudTransactionService } from '../../services/cloud.js';

const service = new CloudTransactionService();

export type CategoryRecordKind = 'expense' | 'income';

/** An income category's GST rate and HSN/SAC (the product tax shape). */
export type CategoryTax = { gst_rate: number; hsn_code: string } | null;

/** What a category write may carry besides its name. */
export interface CategoryWriteOptions {
  /** Income only. */
  taxConfig?: CategoryTax;
  /** The head's Type, Direct or Indirect. Left out, the server keeps / defaults to Indirect. */
  nature?: HeadNature;
  /** Canonical alias for nature. */
  kind?: HeadNature;
}

/** The one create/rename path for expense and income categories. */
export const CATEGORY_API = {
  expense: {
    create: (name: string, { nature, kind }: CategoryWriteOptions = {}) => {
      const type = kind ?? nature;
      return service.createExpenseCategory({ name, ...(type && { nature: type, kind: type }) });
    },
    update: (id: string, name: string, { nature, kind }: CategoryWriteOptions = {}) => {
      const type = kind ?? nature;
      return service.updateExpenseCategory(id, { name, ...(type && { nature: type, kind: type }) });
    },
  },
  income: {
    create: (name: string, { taxConfig, nature, kind }: CategoryWriteOptions = {}) => {
      const type = kind ?? nature;
      return service.createIncomeCategory({
        name,
        taxConfig,
        ...(type && { nature: type, kind: type }),
      });
    },
    update: (id: string, name: string, { taxConfig, nature, kind }: CategoryWriteOptions = {}) => {
      const type = kind ?? nature;
      return service.updateIncomeCategory(id, {
        name,
        taxConfig,
        ...(type && { nature: type, kind: type }),
      });
    },
  },
} as const;
