-- DERIVED from packages/db/migrations/0023_keen_gateway.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

ALTER TABLE "customers" ADD COLUMN "credit_days" integer;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "credit_days" integer;