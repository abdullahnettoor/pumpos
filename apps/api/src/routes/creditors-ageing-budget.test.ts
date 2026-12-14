import { describe, expect, it } from 'vite-plus/test';
import { DrizzleCreditorsAgeingReader } from '../infra/repositories/creditors-ageing-repositories.js';

describe('R10 creditors ageing query budget', () => {
  it('uses one SQL execute regardless of supplier/bill count', async () => {
    let executes = 0;
    const db = {
      execute: async () => {
        executes += 1;
        return [];
      },
    };
    const reader = new DrizzleCreditorsAgeingReader(db as never);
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
