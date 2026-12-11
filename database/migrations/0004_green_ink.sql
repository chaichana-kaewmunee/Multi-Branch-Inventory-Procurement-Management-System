ALTER TABLE "inventory_adjustments" ADD COLUMN "document_no" varchar(50) NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_adjustments" ADD COLUMN "posted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "inventory_adjustment_items_adj_idx" ON "inventory_adjustment_items" USING btree ("adjustment_id");--> statement-breakpoint
ALTER TABLE "inventory_adjustments" ADD CONSTRAINT "inventory_adjustments_org_docno_uq" UNIQUE("organization_id","document_no");