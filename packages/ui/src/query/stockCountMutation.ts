import type { RecordStockCountPayload } from '../services/cloud.js';
import { type VarianceReason, varianceReasonSchema } from '@pump/shared';
import { IDEMPOTENCY_KEY_REUSED } from '@pump/shared';

export interface StockCountRequestIdentity {
  fingerprint: string;
  idempotencyKey: string;
}

export interface PendingTankDip {
  tankId: string;
  tankName: string;
  actualQuantity: number;
  reason?: VarianceReason;
  note?: string;
  status: 'pending' | 'saving' | 'saved' | 'failed';
  error?: string;
  idempotencyKey: string;
  expectedQuantity?: number;
  varianceQuantity?: number;
  /** Advisory messages from the stock count (never blocking). */
  warnings?: string[];
}

export interface PendingTankDipWorkflow {
  expectedCash: number;
  closingCash: number;
  variance: number;
  lastClosedShiftId: string;
  nextTemplateId: string;
  businessDate: string;
  currentBusinessDate: string;
  scheduledStartTime?: string | null;
  scheduledEndTime?: string | null;
  openedAt: string;
  closedAt: string;
  timeZone?: string;
  /** The closed shift's name ("Evening"), for the close page's final state (#534). */
  shiftName?: string | null;
  /**
   * When this tab learnt the shift was closed (epoch ms, #534). A shift status
   * read before it cannot contradict the close; one read after it can.
   */
  seenAt?: number;
  tankDips: PendingTankDip[];
  closeStatus?: 'submitting' | 'closed';
}

interface StockCountResult {
  expectedQuantity: number;
  varianceQuantity: number;
  warnings?: Array<{ message: string }>;
}

interface ApplyPendingTankDipsOptions {
  stationId: string;
  workflow: PendingTankDipWorkflow;
  recordStockCount: (
    payload: RecordStockCountPayload,
    options: { idempotencyKey: string },
  ) => Promise<StockCountResult>;
  onWorkflowChange?: (workflow: PendingTankDipWorkflow) => void;
  createKey?: () => string;
}

export function shouldResetTankDipDraft(
  previousShiftId: string | null,
  activeShiftId: string | null,
): boolean {
  return activeShiftId !== null && activeShiftId !== previousShiftId;
}

export function discardUnrecordedTankDips(
  workflow: PendingTankDipWorkflow,
): PendingTankDipWorkflow {
  return { ...workflow, tankDips: workflow.tankDips.filter((dip) => dip.status === 'saved') };
}

const pendingTankDipKey = (stationId: string) => `pumpos:pending-tank-dips:${stationId}`;
const pendingStockCountKey = 'pumpos:pending-stock-count';

export interface PendingStockCountRequest extends StockCountRequestIdentity {
  payload: RecordStockCountPayload;
}

export function loadPendingStockCountRequest(): PendingStockCountRequest | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return JSON.parse(
      localStorage.getItem(pendingStockCountKey) ?? 'null',
    ) as PendingStockCountRequest | null;
  } catch {
    return null;
  }
}

export function savePendingStockCountRequest(request: PendingStockCountRequest | null): void {
  if (typeof localStorage === 'undefined') return;
  if (request) localStorage.setItem(pendingStockCountKey, JSON.stringify(request));
  else localStorage.removeItem(pendingStockCountKey);
}

export function loadPendingTankDipWorkflow(stationId: string): PendingTankDipWorkflow | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return JSON.parse(
      localStorage.getItem(pendingTankDipKey(stationId)) ?? 'null',
    ) as PendingTankDipWorkflow | null;
  } catch {
    return null;
  }
}

export function savePendingTankDipWorkflow(
  stationId: string,
  workflow: PendingTankDipWorkflow | null,
): void {
  if (typeof localStorage === 'undefined') return;
  if (!workflow || workflow.tankDips.every((dip) => dip.status === 'saved')) {
    localStorage.removeItem(pendingTankDipKey(stationId));
    return;
  }
  localStorage.setItem(
    pendingTankDipKey(stationId),
    JSON.stringify({
      ...workflow,
      tankDips: workflow.tankDips.map((dip) =>
        dip.status === 'saving' ? { ...dip, status: 'pending' } : dip,
      ),
    }),
  );
}

export async function applyPendingTankDips({
  stationId,
  workflow,
  recordStockCount,
  onWorkflowChange,
  createKey = createStockCountIdempotencyKey,
}: ApplyPendingTankDipsOptions): Promise<PendingTankDipWorkflow> {
  let current = workflow;
  const updateDip = (tankId: string, update: Partial<PendingTankDip>) => {
    current = {
      ...current,
      tankDips: current.tankDips.map((dip) =>
        dip.tankId === tankId ? { ...dip, ...update } : dip,
      ),
    };
    savePendingTankDipWorkflow(stationId, current);
    onWorkflowChange?.(current);
  };

  for (const dip of workflow.tankDips) {
    if (dip.status === 'saved') continue;
    updateDip(dip.tankId, { status: 'saving', error: undefined });
    try {
      const accepted = await recordStockCount(
        {
          stationId,
          shiftId: workflow.lastClosedShiftId,
          tankId: dip.tankId,
          actualQuantity: dip.actualQuantity,
          reason:
            dip.reason && varianceReasonSchema.safeParse(dip.reason).success
              ? dip.reason
              : undefined,
          note: dip.note,
        },
        { idempotencyKey: dip.idempotencyKey },
      );
      updateDip(dip.tankId, {
        status: 'saved',
        error: undefined,
        expectedQuantity: Number(accepted.expectedQuantity),
        varianceQuantity: Number(accepted.varianceQuantity),
        warnings: accepted.warnings?.map((w) => w.message),
      });
    } catch (error: unknown) {
      const mutationError =
        typeof error === 'object' && error !== null
          ? (error as { code?: string; message?: string })
          : undefined;
      updateDip(dip.tankId, {
        status: 'failed',
        error: mutationError?.message || 'Failed to save Tank Dip',
        idempotencyKey: isAmbiguousMutationError(mutationError) ? dip.idempotencyKey : createKey(),
      });
    }
  }

  return current;
}

export function isAmbiguousMutationError(error: { code?: string } | null | undefined): boolean {
  return (
    error?.code === 'NETWORK' ||
    error?.code === 'CONFLICT' ||
    error?.code === IDEMPOTENCY_KEY_REUSED ||
    error?.code === 'BAD_RESPONSE'
  );
}

export function createStockCountIdempotencyKey(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `stock-count-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function resolveStockCountRequestIdentity(
  current: StockCountRequestIdentity | null | undefined,
  payload: RecordStockCountPayload,
  createKey = createStockCountIdempotencyKey,
): StockCountRequestIdentity {
  const fingerprint = JSON.stringify(payload);
  return current?.fingerprint === fingerprint
    ? current
    : { fingerprint, idempotencyKey: createKey() };
}
