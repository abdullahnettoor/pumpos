-- DERIVED from packages/db/migrations/0022_uneven_lady_bullseye.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

ALTER TABLE "stock_variances" ADD CONSTRAINT "stock_variances_reason_valid" CHECK ("stock_variances"."reason" IS NULL OR "stock_variances"."reason" IN ('Evaporation', 'Leakage', 'Meter Error', 'Spillage', 'Entry Mistake'));