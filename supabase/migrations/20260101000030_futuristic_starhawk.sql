-- DERIVED from packages/db/migrations/0030_futuristic_starhawk.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

CREATE TABLE "party_balance_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"business_date" varchar(10) NOT NULL,
	"total_debtors" numeric(14, 2) NOT NULL,
	"total_payables" numeric(14, 2) NOT NULL,
	"per_party" jsonb NOT NULL,
	"generated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "party_balance_snapshots" ADD CONSTRAINT "party_balance_snapshots_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_balance_snapshots" ADD CONSTRAINT "party_balance_snapshots_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "party_balance_snapshots_org_station_date_uniq" ON "party_balance_snapshots" USING btree ("organization_id","station_id","business_date");