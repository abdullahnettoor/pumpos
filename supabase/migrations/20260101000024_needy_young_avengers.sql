-- DERIVED from packages/db/migrations/0024_needy_young_avengers.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

ALTER TABLE "expense_categories" ADD COLUMN "kind" varchar(10) DEFAULT 'INDIRECT' NOT NULL;--> statement-breakpoint
ALTER TABLE "income_categories" ADD COLUMN "kind" varchar(10) DEFAULT 'INDIRECT' NOT NULL;