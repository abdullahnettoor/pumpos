import { describe, expect, it } from 'vite-plus/test';
import { DrizzleDailyDebtorsPayablesReader } from '../infra/repositories/daily-debtors-payables-repositories.js';

describe('R18 daily debtors & payables query budget', () => {
  it('uses two SQL executes regardless of customer/supplier/bill count', async () => {
    let executes = 0;
    const db = {
      execute: async () => {
        executes += 1;
        return [];
      },
    };
    const reader = new DrizzleDailyDebtorsPayablesReader(db as never);
    await reader.read({
      organizationId: 'org-1',
      stationId: 'st-1',
      from: '2026-12-01',
      to: '2026-12-09',
    });
    expect(executes).toBe(2);
  });
});
