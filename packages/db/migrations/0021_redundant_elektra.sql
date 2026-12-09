ALTER TABLE "products" ADD COLUMN "variance_tolerance_pct" numeric(5, 2) DEFAULT '0.50' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_variances" ADD COLUMN "note" varchar(500);