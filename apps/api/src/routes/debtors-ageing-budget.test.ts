import { describe, expect, it } from 'vite-plus/test';
import { DrizzleDebtorsAgeingReader } from '../infra/repositories/debtors-ageing-repositories.js';

describe('R09 debtors ageing query budget', () => {
  it('uses one SQL execute regardless of party/bill count', async () => {
    let executes = 0;
    const db = {
      execute: async () => {
        executes += 1;
        return [];
      },
    };
    const reader = new DrizzleDebtorsAgeingReader(db as never);
    await reader.read({ organizationId: 'org-1', stationId: 'st-1', asOf: '2026-12-09' });
    await reader.read({
      organizationId: 'org-1',
      stationId: 'st-1',
      asOf: '2026-12-09',
      bucket: '90+',
    });
    expect(executes).toBe(2);
  });
});
