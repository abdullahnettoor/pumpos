ALTER TABLE "shifts" ADD COLUMN "cancelled_at" timestamp;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;