-- DERIVED from packages/db/migrations/0005_add_open_shift_locks.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

CREATE TABLE "open_shift_locks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"resource_type" varchar(16) NOT NULL,
	"resource_id" uuid NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "shifts_station_open_uniq";--> statement-breakpoint
ALTER TABLE "open_shift_locks" ADD CONSTRAINT "open_shift_locks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_shift_locks" ADD CONSTRAINT "open_shift_locks_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_shift_locks" ADD CONSTRAINT "open_shift_locks_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "open_shift_locks_resource_uniq" ON "open_shift_locks" USING btree ("organization_id","station_id","resource_type","resource_id");--> statement-breakpoint
CREATE INDEX "open_shift_locks_shift_idx" ON "open_shift_locks" USING btree ("shift_id");