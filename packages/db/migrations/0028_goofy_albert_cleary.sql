ALTER TABLE "expenses" ADD COLUMN "document_number" varchar(100) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "other_income" ADD COLUMN "document_number" varchar(100) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_transactions" ADD COLUMN "document_number" varchar(100) DEFAULT '' NOT NULL;