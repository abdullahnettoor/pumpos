-- DERIVED from packages/db/migrations/0027_bouncy_terrax.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

ALTER TABLE "attendant_handovers" ADD COLUMN "denomination_count" jsonb;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "denomination_count" jsonb;