-- DERIVED from packages/db/migrations/0020_flaky_wong.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

ALTER TABLE "products" ADD COLUMN "reorder_level" numeric(14, 3);