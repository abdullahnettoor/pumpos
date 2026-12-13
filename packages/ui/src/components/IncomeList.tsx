import React from 'react';
import { CategoryRecordPage } from './categories/CategoryRecordPage.js';

interface IncomeListProps {
  selectedStation: any | null;
  userRole?: string;
}

/** Income: the shared Expense / Income page with `kind="income"` (#529). */
export const IncomeList: React.FC<IncomeListProps> = ({ selectedStation, userRole }) => (
  <CategoryRecordPage kind="income" selectedStation={selectedStation} userRole={userRole} />
);
