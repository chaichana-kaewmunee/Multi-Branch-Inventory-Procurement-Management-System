-- Procurement integrity (Gate 4 prep).
-- 1) Composite foreign keys so child rows can only point at a parent in the same organization.
-- 2) Quantity / cost CHECK backstops (service validates first; DB is the last line).
-- 3) Indexes that the FK lookups and PO/GRN reads use.
-- 4) SEC-15-style lock: goods_receipt_items is append-only for the API (no DELETE).
--    Lock is applied only when api_user exists (role is created outside migrations).

-- Parent keys needed by composite FKs.
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_id_org_uq" UNIQUE ("id", "organization_id");
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_id_org_uq" UNIQUE ("id", "organization_id");
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_id_org_uq" UNIQUE ("id", "organization_id");

-- purchase_order_items -> purchase_orders (same org)
ALTER TABLE "purchase_order_items"
  ADD CONSTRAINT "purchase_order_items_po_fk"
  FOREIGN KEY ("purchase_order_id", "organization_id")
  REFERENCES "purchase_orders" ("id", "organization_id");
CREATE INDEX "purchase_order_items_po_idx" ON "purchase_order_items" ("purchase_order_id");

-- goods_receipts -> purchase_orders (same org)
ALTER TABLE "goods_receipts"
  ADD CONSTRAINT "goods_receipts_po_fk"
  FOREIGN KEY ("purchase_order_id", "organization_id")
  REFERENCES "purchase_orders" ("id", "organization_id");

-- goods_receipt_items -> goods_receipts and purchase_order_items (same org)
ALTER TABLE "goods_receipt_items"
  ADD CONSTRAINT "goods_receipt_items_gr_fk"
  FOREIGN KEY ("goods_receipt_id", "organization_id")
  REFERENCES "goods_receipts" ("id", "organization_id");
ALTER TABLE "goods_receipt_items"
  ADD CONSTRAINT "goods_receipt_items_poi_fk"
  FOREIGN KEY ("purchase_order_item_id", "organization_id")
  REFERENCES "purchase_order_items" ("id", "organization_id");
CREATE INDEX "goods_receipt_items_gr_idx" ON "goods_receipt_items" ("goods_receipt_id");
CREATE INDEX "goods_receipt_items_poi_idx" ON "goods_receipt_items" ("purchase_order_item_id");

-- Quantity and cost rules.
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_qty_ck" CHECK ("quantity" > 0);
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_cost_ck" CHECK ("unit_cost" >= 0);
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_received_ck" CHECK ("received_quantity" >= 0);
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_qty_ck" CHECK ("quantity" > 0);
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_items_damaged_ck" CHECK ("damaged_quantity" >= 0);

-- append-only: API may insert and read goods receipt lines, never delete them.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'api_user') THEN
    REVOKE DELETE ON TABLE "goods_receipt_items" FROM api_user;
  ELSE
    RAISE WARNING 'goods_receipt_items lock skipped: role api_user not found';
  END IF;
END
$$;
