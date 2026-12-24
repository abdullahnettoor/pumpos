-- DERIVED from packages/db/migrations/0003_add_handover_expenses.sql by
-- `npm run db:sync-supabase -w @pump/db`. Edit the source, never this copy.

CREATE TABLE "handover_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"handover_id" uuid NOT NULL,
	"du_id" uuid NOT NULL,
	"attendant_id" uuid NOT NULL,
	"mode" varchar(24) NOT NULL,
	"category_id" uuid NOT NULL,
	"product_id" uuid,
	"nozzle_id" uuid,
	"quantity" numeric(12, 3),
	"unit_price" numeric(10, 2),
	"amount" numeric(12, 2) NOT NULL,
	"vehicle_number" varchar(40),
	"note" text,
	"posted_expense_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "handover_expenses_mode_valid" CHECK ("handover_expenses"."mode" = 'CASH_DRAWER' OR ("handover_expenses"."mode" = 'STOCK_OWN_USE' AND "handover_expenses"."product_id" IS NOT NULL AND "handover_expenses"."quantity" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "attendant_handovers" ADD COLUMN "drawer_expense_total" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "attendant_handovers" ADD COLUMN "own_use_total" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "handover_expenses" ADD CONSTRAINT "handover_expenses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_expenses" ADD CONSTRAINT "handover_expenses_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_expenses" ADD CONSTRAINT "handover_expenses_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_expenses" ADD CONSTRAINT "handover_expenses_handover_id_attendant_handovers_id_fk" FOREIGN KEY ("handover_id") REFERENCES "public"."attendant_handovers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_expenses" ADD CONSTRAINT "handover_expenses_du_id_dispenser_units_id_fk" FOREIGN KEY ("du_id") REFERENCES "public"."dispenser_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_expenses" ADD CONSTRAINT "handover_expenses_attendant_id_users_id_fk" FOREIGN KEY ("attendant_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_expenses" ADD CONSTRAINT "handover_expenses_category_id_expense_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."expense_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_expenses" ADD CONSTRAINT "handover_expenses_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_expenses" ADD CONSTRAINT "handover_expenses_nozzle_id_nozzles_id_fk" FOREIGN KEY ("nozzle_id") REFERENCES "public"."nozzles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_expenses" ADD CONSTRAINT "handover_expenses_posted_expense_id_expenses_id_fk" FOREIGN KEY ("posted_expense_id") REFERENCES "public"."expenses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_expenses" ADD CONSTRAINT "handover_expenses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "handover_expenses_handover_idx" ON "handover_expenses" USING btree ("handover_id");--> statement-breakpoint
CREATE INDEX "handover_expenses_org_station_shift_idx" ON "handover_expenses" USING btree ("organization_id","station_id","shift_id");