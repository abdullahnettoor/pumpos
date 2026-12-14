import { sql } from 'drizzle-orm';
import { schema, type DbExecutor } from '@pump/db';
import type { DocumentNumberGenerator } from '@pump/core';

const PREFIXES: Record<string, string> = {
  SALE: 'SAL',
  COLLECTION: 'COLL',
  PURCHASE: 'PUR',
  EXPENSE: 'EXP',
  PAYMENT: 'PAY',
  DECANTATION: 'DEC',
};

/**
 * Generates human-readable, collision-resistant document numbers.
 * Format: PREFIX-<base36 timestamp>-<random>. Good enough for per-document
 * identity; a strictly monotonic sequence can replace this later.
 */
export class TimestampDocumentNumberGenerator implements DocumentNumberGenerator {
  async next(documentType: string): Promise<string> {
    const prefix = PREFIXES[documentType] ?? documentType.slice(0, 4).toUpperCase();
    const ts = Date.now().toString(36).toUpperCase();
    const rand = Math.floor(Math.random() * 1296)
      .toString(36)
      .toUpperCase()
      .padStart(2, '0');
    return `${prefix}-${ts}${rand}`;
  }
}

/** Gapless organization-level voucher number generator for office records. */
export class SequenceDocumentNumberGenerator implements DocumentNumberGenerator {
  constructor(
    private readonly db: DbExecutor,
    private readonly organizationId: string,
  ) {}

  async next(documentType: string): Promise<string> {
    const series =
      documentType === 'EXPENSE'
        ? 'EXP'
        : documentType === 'INCOME'
          ? 'INC'
          : documentType === 'SUPPLIER_PAYMENT'
            ? 'SPY'
            : documentType.slice(0, 4).toUpperCase();
    const rows = await this.db
      .insert(schema.documentSequences)
      .values({
        organizationId: this.organizationId,
        docType: series,
        scope: '',
        financialYear: '',
        lastNumber: 1,
      })
      .onConflictDoUpdate({
        target: [
          schema.documentSequences.organizationId,
          schema.documentSequences.docType,
          schema.documentSequences.scope,
          schema.documentSequences.financialYear,
        ],
        set: { lastNumber: sql`${schema.documentSequences.lastNumber} + 1` },
      })
      .returning({ lastNumber: schema.documentSequences.lastNumber });
    return `${series}-${String(rows[0].lastNumber).padStart(6, '0')}`;
  }
}
