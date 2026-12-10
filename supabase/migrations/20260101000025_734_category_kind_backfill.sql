-- DERIVED from packages/db/migrations/0025_734_category_kind_backfill.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

UPDATE expense_categories
SET kind = CASE WHEN upper(trim(nature)) = 'DIRECT' THEN 'DIRECT' ELSE 'INDIRECT' END,
    nature = CASE WHEN upper(trim(nature)) = 'DIRECT' THEN 'DIRECT' ELSE 'INDIRECT' END;

UPDATE income_categories
SET kind = CASE WHEN upper(trim(nature)) = 'DIRECT' THEN 'DIRECT' ELSE 'INDIRECT' END,
    nature = CASE WHEN upper(trim(nature)) = 'DIRECT' THEN 'DIRECT' ELSE 'INDIRECT' END;