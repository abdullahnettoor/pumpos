-- DERIVED from packages/db/migrations/0007_add_shift_plans.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

CREATE TABLE "shift_plan_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"du_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shift_plan_terminal_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"terminal_id" uuid NOT NULL,
	"du_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shift_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"business_date" varchar(10) NOT NULL,
	"shift_template_id" uuid NOT NULL,
	"status" varchar(20) DEFAULT 'PLANNED' NOT NULL,
	"opened_shift_id" uuid,
	"notes" text,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shift_plan_assignments" ADD CONSTRAINT "shift_plan_assignments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plan_assignments" ADD CONSTRAINT "shift_plan_assignments_plan_id_shift_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."shift_plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plan_assignments" ADD CONSTRAINT "shift_plan_assignments_du_id_dispenser_units_id_fk" FOREIGN KEY ("du_id") REFERENCES "public"."dispenser_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plan_assignments" ADD CONSTRAINT "shift_plan_assignments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plan_terminal_links" ADD CONSTRAINT "shift_plan_terminal_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plan_terminal_links" ADD CONSTRAINT "shift_plan_terminal_links_plan_id_shift_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."shift_plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plan_terminal_links" ADD CONSTRAINT "shift_plan_terminal_links_terminal_id_payment_terminals_id_fk" FOREIGN KEY ("terminal_id") REFERENCES "public"."payment_terminals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plan_terminal_links" ADD CONSTRAINT "shift_plan_terminal_links_du_id_dispenser_units_id_fk" FOREIGN KEY ("du_id") REFERENCES "public"."dispenser_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plans" ADD CONSTRAINT "shift_plans_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plans" ADD CONSTRAINT "shift_plans_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plans" ADD CONSTRAINT "shift_plans_shift_template_id_shift_templates_id_fk" FOREIGN KEY ("shift_template_id") REFERENCES "public"."shift_templates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plans" ADD CONSTRAINT "shift_plans_opened_shift_id_shifts_id_fk" FOREIGN KEY ("opened_shift_id") REFERENCES "public"."shifts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plans" ADD CONSTRAINT "shift_plans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_plans" ADD CONSTRAINT "shift_plans_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shift_plan_assignments_plan_du_uniq" ON "shift_plan_assignments" USING btree ("plan_id","du_id");--> statement-breakpoint
CREATE INDEX "shift_plan_assignments_user_idx" ON "shift_plan_assignments" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shift_plan_terminal_links_plan_terminal_uniq" ON "shift_plan_terminal_links" USING btree ("plan_id","terminal_id");--> statement-breakpoint
CREATE INDEX "shift_plan_terminal_links_plan_idx" ON "shift_plan_terminal_links" USING btree ("plan_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shift_plans_station_date_template_uniq" ON "shift_plans" USING btree ("organization_id","station_id","business_date","shift_template_id") WHERE "shift_plans"."archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX "shift_plans_station_date_idx" ON "shift_plans" USING btree ("organization_id","station_id","business_date");--> statement-breakpoint
CREATE INDEX "shift_plans_opened_shift_idx" ON "shift_plans" USING btree ("opened_shift_id");