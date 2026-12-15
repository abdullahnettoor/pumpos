import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import worker from '../index.js';
import {
  HyperdriveCircuitBreaker,
  formatServerTiming,
  hyperdriveBreaker,
  isHyperdriveQuotaError,
  resolveDbConnection,
} from './db-connection.js';

const HYPERDRIVE_URL = 'postgresql://hyperdrive.internal/pumpos';
const DIRECT_URL = 'postgresql://postgres@aws-0-ap-south-1.pooler.supabase.com:6543/postgres';

describe('db-connection (#233)', () => {
  describe('resolveDbConnection', () => {
    it('selects hyperdrive when HYPERDRIVE is bound and breaker is closed, even if SUPABASE_DIRECT_URL is set', () => {
      const breaker = new HyperdriveCircuitBreaker(() => Date.UTC(2026, 11, 15, 10, 0, 0));
      const resolved = resolveDbConnection(
        {
          HYPERDRIVE: { connectionString: HYPERDRIVE_URL },
          SUPABASE_DIRECT_URL: DIRECT_URL,
        },
        breaker,
      );
      expect(resolved).toEqual({ connectionString: HYPERDRIVE_URL, source: 'hyperdrive' });
    });

    it('selects direct when HYPERDRIVE binding is absent and SUPABASE_DIRECT_URL is set', () => {
      const breaker = new HyperdriveCircuitBreaker(() => Date.UTC(2026, 11, 15, 10, 0, 0));
      const resolved = resolveDbConnection({ SUPABASE_DIRECT_URL: DIRECT_URL }, breaker);
      expect(resolved).toEqual({ connectionString: DIRECT_URL, source: 'direct' });
    });

    it('selects direct when breaker is open and SUPABASE_DIRECT_URL is set', () => {
      const breaker = new HyperdriveCircuitBreaker(
        () => Date.UTC(2026, 11, 15, 10, 0, 0),
        () => {},
      );
      breaker.trip('Hyperdrive daily usage limit reached');
      const resolved = resolveDbConnection(
        {
          HYPERDRIVE: { connectionString: HYPERDRIVE_URL },
          SUPABASE_DIRECT_URL: DIRECT_URL,
        },
        breaker,
      );
      expect(resolved).toEqual({ connectionString: DIRECT_URL, source: 'direct' });
    });

    it('keeps using hyperdrive when breaker is open if SUPABASE_DIRECT_URL is not configured', () => {
      const breaker = new HyperdriveCircuitBreaker(
        () => Date.UTC(2026, 11, 15, 10, 0, 0),
        () => {},
      );
      breaker.trip('quota');
      const resolved = resolveDbConnection(
        { HYPERDRIVE: { connectionString: HYPERDRIVE_URL } },
        breaker,
      );
      expect(resolved).toEqual({ connectionString: HYPERDRIVE_URL, source: 'hyperdrive' });
    });

    it('throws a clear configuration error when neither HYPERDRIVE nor SUPABASE_DIRECT_URL is set', () => {
      const breaker = new HyperdriveCircuitBreaker(() => Date.UTC(2026, 11, 15, 10, 0, 0));
      expect(() => resolveDbConnection({}, breaker)).toThrow(
        /HYPERDRIVE binding is missing and SUPABASE_DIRECT_URL is not set/,
      );
    });
  });

  describe('isHyperdriveQuotaError', () => {
    it('detects Cloudflare Hyperdrive daily-quota phrases in message or cause (case-insensitive)', () => {
      expect(isHyperdriveQuotaError(new Error('Hyperdrive USAGE LIMIT exceeded'))).toBe(true);
      expect(
        isHyperdriveQuotaError({
          message: 'Query failed',
          cause: new Error('Daily quota renews at 00:00 UTC'),
        }),
      ).toBe(true);
    });

    it('returns false for ordinary database errors', () => {
      expect(
        isHyperdriveQuotaError(new Error('duplicate key value violates unique constraint')),
      ).toBe(false);
      expect(isHyperdriveQuotaError(null)).toBe(false);
    });
  });

  describe('HyperdriveCircuitBreaker', () => {
    it('logs a warning on the first trip and stays silent on subsequent trips in the same window', () => {
      const now = Date.UTC(2026, 11, 15, 10, 0, 0);
      const warn = vi.fn();
      const breaker = new HyperdriveCircuitBreaker(() => now, warn);

      expect(breaker.isOpen()).toBe(false);
      breaker.trip('Daily usage limit exceeded');
      expect(breaker.isOpen()).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toContain('[HYPERDRIVE FALLBACK TRIPPED]');
      expect(warn.mock.calls[0]![0]).toContain('2026-12-16T00:00:00.000Z');
      expect(warn.mock.calls[0]![0]).toContain('Daily usage limit exceeded');

      // Second trip within the same UTC day does not spam logs.
      breaker.trip('Daily usage limit exceeded');
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('auto-resets at next UTC midnight when midnight is more than 5 minutes away', () => {
      let current = Date.UTC(2026, 11, 15, 14, 30, 0);
      const warn = vi.fn();
      const breaker = new HyperdriveCircuitBreaker(() => current, warn);

      const until = breaker.trip('usage limit');
      expect(until).toBe(Date.UTC(2026, 11, 16, 0, 0, 0));

      current = Date.UTC(2026, 11, 15, 23, 59, 59);
      expect(breaker.isOpen()).toBe(true);

      current = Date.UTC(2026, 11, 16, 0, 0, 0);
      expect(breaker.isOpen()).toBe(false);

      // A new trip after reset logs again.
      breaker.trip('usage limit again');
      expect(warn).toHaveBeenCalledTimes(2);
    });

    it('holds the breaker open for at least 5 minutes when tripped right before UTC midnight', () => {
      let current = Date.UTC(2026, 11, 15, 23, 58, 0);
      const breaker = new HyperdriveCircuitBreaker(
        () => current,
        () => {},
      );

      const until = breaker.trip('usage limit');
      expect(until).toBe(Date.UTC(2026, 11, 16, 0, 3, 0));

      // Still open at UTC midnight (only 2 minutes elapsed).
      current = Date.UTC(2026, 11, 16, 0, 0, 0);
      expect(breaker.isOpen()).toBe(true);

      // Closes once the 5-minute floor has elapsed.
      current = Date.UTC(2026, 11, 16, 0, 3, 0);
      expect(breaker.isOpen()).toBe(false);
    });
  });

  describe('formatServerTiming', () => {
    it('emits db;desc="hyperdrive" or db;desc="direct" alongside app duration', () => {
      expect(formatServerTiming(14, 'hyperdrive')).toBe('app;dur=14, db;desc="hyperdrive"');
      expect(formatServerTiming(27, 'direct')).toBe('app;dur=27, db;desc="direct"');
    });

    it('emits only app duration when no DB connection source was resolved', () => {
      expect(formatServerTiming(3)).toBe('app;dur=3');
    });
  });

  describe('HTTP Server-Timing header on /health', () => {
    afterEach(() => {
      hyperdriveBreaker.reset();
    });

    it('emits db;desc="hyperdrive" when HYPERDRIVE is bound and breaker is closed', async () => {
      const res = await worker.fetch(new Request('https://api.pumpos.app/health'), {
        HYPERDRIVE: { connectionString: HYPERDRIVE_URL } as Hyperdrive,
        SUPABASE_DIRECT_URL: DIRECT_URL,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('Server-Timing')).toMatch(/^app;dur=\d+, db;desc="hyperdrive"$/);
    });

    it('emits db;desc="direct" when only SUPABASE_DIRECT_URL is configured', async () => {
      const res = await worker.fetch(new Request('https://api.pumpos.app/health'), {
        HYPERDRIVE: undefined as unknown as Hyperdrive,
        SUPABASE_DIRECT_URL: DIRECT_URL,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('Server-Timing')).toMatch(/^app;dur=\d+, db;desc="direct"$/);
    });
  });
});
