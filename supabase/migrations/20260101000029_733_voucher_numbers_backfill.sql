-- DERIVED from packages/db/migrations/0029_733_voucher_numbers_backfill.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

WITH numbered AS (
  SELECT id, organization_id,
         'EXP-' || LPAD(ROW_NUMBER() OVER (PARTITION BY organization_id ORDER BY created_at, id)::text, 6, '0') AS voucher
  FROM expenses
  WHERE COALESCE(document_number, '') = ''
)
UPDATE expenses e SET document_number = numbered.voucher
FROM numbered WHERE e.id = numbered.id;

WITH numbered AS (
  SELECT id, organization_id,
         'INC-' || LPAD(ROW_NUMBER() OVER (PARTITION BY organization_id ORDER BY created_at, id)::text, 6, '0') AS voucher
  FROM other_income
  WHERE COALESCE(document_number, '') = ''
)
UPDATE other_income i SET document_number = numbered.voucher
FROM numbered WHERE i.id = numbered.id;

WITH numbered AS (
  SELECT id, organization_id,
         'SPY-' || LPAD(ROW_NUMBER() OVER (PARTITION BY organization_id ORDER BY created_at, id)::text, 6, '0') AS voucher
  FROM supplier_transactions
  WHERE transaction_type = 'Payment' AND COALESCE(document_number, '') = ''
)
UPDATE supplier_transactions s SET document_number = numbered.voucher
FROM numbered WHERE s.id = numbered.id;

INSERT INTO document_sequences (organization_id, doc_type, scope, financial_year, last_number)
SELECT organization_id, 'EXP', '', '', COALESCE(MAX((regexp_match(document_number, '-([0-9]+)$'))[1]::integer), 0)
FROM expenses WHERE document_number LIKE 'EXP-%'
GROUP BY organization_id
ON CONFLICT (organization_id, doc_type, scope, financial_year)
DO UPDATE SET last_number = GREATEST(document_sequences.last_number, EXCLUDED.last_number);

INSERT INTO document_sequences (organization_id, doc_type, scope, financial_year, last_number)
SELECT organization_id, 'INC', '', '', COALESCE(MAX((regexp_match(document_number, '-([0-9]+)$'))[1]::integer), 0)
FROM other_income WHERE document_number LIKE 'INC-%'
GROUP BY organization_id
ON CONFLICT (organization_id, doc_type, scope, financial_year)
DO UPDATE SET last_number = GREATEST(document_sequences.last_number, EXCLUDED.last_number);

INSERT INTO document_sequences (organization_id, doc_type, scope, financial_year, last_number)
SELECT organization_id, 'SPY', '', '', COALESCE(MAX((regexp_match(document_number, '-([0-9]+)$'))[1]::integer), 0)
FROM supplier_transactions WHERE transaction_type = 'Payment' AND document_number LIKE 'SPY-%'
GROUP BY organization_id
ON CONFLICT (organization_id, doc_type, scope, financial_year)
DO UPDATE SET last_number = GREATEST(document_sequences.last_number, EXCLUDED.last_number);
