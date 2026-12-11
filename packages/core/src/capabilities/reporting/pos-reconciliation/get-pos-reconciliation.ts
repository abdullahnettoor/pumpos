import { z } from 'zod';
import type { PosReconciliationFilters, PosReconciliationReport } from '@pump/shared';
import { err, forbiddenError, ok, validationError } from '../../../kernel/index.js';
import type { ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import { composePosReconciliationReport } from './compose.js';
import type { PosReconciliationReader } from './ports.js';

export interface GetPosReconciliationCommand extends PosReconciliationFilters {
  stationId: string;
  from: string;
  to: string;
}

const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected a YYYY-MM-DD Business Date');

const schema = z
  .object({
    stationId: z.string().min(1, 'stationId is required'),
    from: businessDate,
    to: businessDate,
    settledTo: businessDate.optional(),
    mode: z.enum(['Cash', 'Card', 'UPI', 'Credit', 'OMC card']).optional(),
    terminalId: z.string().uuid().optional(),
  })
  .refine((v) => v.from <= v.to, { message: '`from` must not be after `to`', path: ['from'] })
  .refine((v) => !v.settledTo || v.settledTo >= v.from, {
    message: '`settledTo` must not be before `from`',
    path: ['settledTo'],
  });

export interface GetPosReconciliationDeps {
  reader: PosReconciliationReader;
}

/**
 * Compose one Station's POS Collection & Reconciliation Report (R08, #743).
 *
 * Read-only: composes Shift Summary payment splits, Handover terminal entries,
 * and Ledger settlement / MDR entries up to `settledTo`.
 */
export class GetPosReconciliation implements UseCase<
  GetPosReconciliationCommand,
  PosReconciliationReport
> {
  constructor(private readonly deps: GetPosReconciliationDeps) {}

  async execute(
    input: GetPosReconciliationCommand,
    ctx: ExecutionContext,
  ): Promise<Result<PosReconciliationReport>> {
    const p = schema.safeParse(input);
    if (!p.success) {
      return err(
        validationError('Invalid GetPosReconciliation query', { issues: p.error.flatten() }),
      );
    }
    if (ctx.stationId && ctx.stationId !== p.data.stationId) {
      return err(forbiddenError('No access to this station'));
    }

    const settledTo = p.data.settledTo ?? p.data.to;

    const source = await this.deps.reader.read({
      organizationId: ctx.organizationId,
      stationId: p.data.stationId,
      from: p.data.from,
      to: p.data.to,
      settledTo,
    });

    return ok(
      composePosReconciliationReport(
        source,
        {
          stationId: p.data.stationId,
          from: p.data.from,
          to: p.data.to,
          settledTo,
          generatedAt: ctx.clock.now().toISOString(),
        },
        {
          settledTo,
          mode: p.data.mode,
          terminalId: p.data.terminalId,
        },
      ),
    );
  }
}
