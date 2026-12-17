/**
 * Database connection selector and per-isolate Hyperdrive circuit breaker (#233).
 *
 * Primary path: Cloudflare Hyperdrive (`env.HYPERDRIVE.connectionString`) for
 * edge query caching and connection pooling.
 *
 * Fallback path: `env.SUPABASE_DIRECT_URL` (optional secret, typically Supabase
 * Supavisor transaction pooler on port 6543), used ONLY when:
 *   (a) the Hyperdrive binding is absent, or
 *   (b) the per-isolate circuit breaker has tripped after a Hyperdrive
 *       daily-quota / usage-limit error.
 *
 * Reset behavior:
 *   Each Worker isolate holds its own breaker state (`hyperdriveBreaker`).
 *   When tripped, the breaker routes subsequent requests in that isolate to
 *   `SUPABASE_DIRECT_URL` until the later of:
 *     - the next UTC midnight (`00:00:00Z`, when Cloudflare's daily quota resets), or
 *     - `now + 5 minutes` (a minimum hold floor so a trip right before midnight
 *       does not immediately flap back into a still-throttled Hyperdrive).
 *   Once `now() >= disabledUntilMs`, `isOpen()` returns `false` automatically
 *   with no manual intervention or global coordination needed.
 */

export type DbConnectionSource = 'hyperdrive' | 'direct';

export interface DbConnectionEnv {
  HYPERDRIVE?: { connectionString?: string };
  SUPABASE_DIRECT_URL?: string;
}

export interface ResolvedDbConnection {
  connectionString: string;
  source: DbConnectionSource;
}

const MIN_BREAKER_HOLD_MS = 5 * 60_000;

export class HyperdriveCircuitBreaker {
  private disabledUntilMs = 0;

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly warn: (message: string) => void = (message) => console.warn(message),
  ) {}

  isOpen(): boolean {
    return this.now() < this.disabledUntilMs;
  }

  disabledUntil(): number {
    return this.disabledUntilMs;
  }

  /**
   * Trip the breaker until next UTC midnight or `now + 5 minutes`, whichever
   * is later. Logs a warning on the first trip for a window; subsequent trips
   * within the same window are silent.
   */
  trip(reason: string): number {
    const now = this.now();
    const d = new Date(now);
    const nextMidnightUtc = Date.UTC(
      d.getUTCFullYear(),
      d.getUTCMonth(),
      d.getUTCDate() + 1,
      0,
      0,
      0,
    );
    const until = Math.max(now + MIN_BREAKER_HOLD_MS, nextMidnightUtc);
    if (until > this.disabledUntilMs) {
      this.warn(
        `[HYPERDRIVE FALLBACK TRIPPED] Routing to SUPABASE_DIRECT_URL until ${new Date(until).toISOString()}. Reason: ${reason}`,
      );
    }
    this.disabledUntilMs = until;
    return until;
  }

  reset(): void {
    this.disabledUntilMs = 0;
  }
}

/** Per-isolate circuit breaker shared across requests in the same Worker isolate. */
export const hyperdriveBreaker = new HyperdriveCircuitBreaker();

function errorText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.message;
  if (value && typeof value === 'object' && 'message' in value) {
    const msg = (value as { message?: unknown }).message;
    if (typeof msg === 'string') return msg;
  }
  return '';
}

export function isHyperdriveQuotaError(err: unknown): boolean {
  const own = errorText(err);
  const causeObj =
    err && typeof err === 'object' && 'cause' in err
      ? (err as { cause?: unknown }).cause
      : undefined;
  const cause = errorText(causeObj);
  const blob = `${own} ${cause}`.toLowerCase();
  // Cloudflare's Hyperdrive daily-quota message includes both phrases.
  return blob.includes('usage limit') || blob.includes('renews at');
}

export function resolveDbConnection(
  env: DbConnectionEnv,
  breaker: HyperdriveCircuitBreaker = hyperdriveBreaker,
): ResolvedDbConnection {
  const hyperdriveConn = env.HYPERDRIVE?.connectionString;
  const directConn = env.SUPABASE_DIRECT_URL;
  const useDirect = !!directConn && (!hyperdriveConn || breaker.isOpen());

  if (useDirect) {
    return { connectionString: directConn, source: 'direct' };
  }
  if (hyperdriveConn) {
    return { connectionString: hyperdriveConn, source: 'hyperdrive' };
  }
  throw new Error(
    'No database connection available: HYPERDRIVE binding is missing and SUPABASE_DIRECT_URL is not set',
  );
}

/**
 * Format the HTTP `Server-Timing` header so operators and curl/DevTools checks
 * can immediately see whether a request used Hyperdrive or the direct fallback.
 */
export function formatServerTiming(durationMs: number, dbSource?: DbConnectionSource): string {
  return dbSource ? `app;dur=${durationMs}, db;desc="${dbSource}"` : `app;dur=${durationMs}`;
}
