-- DERIVED from packages/db/migrations/0028_goofy_albert_cleary.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

ALTER TABLE "expenses" ADD COLUMN "document_number" varchar(100) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "other_income" ADD COLUMN "document_number" varchar(100) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_transactions" ADD COLUMN "document_number" varchar(100) DEFAULT '' NOT NULL;