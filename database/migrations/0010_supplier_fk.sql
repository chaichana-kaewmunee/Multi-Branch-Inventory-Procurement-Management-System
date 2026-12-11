-- Procurement (Gate 4, phase 1): cross-tenant safe supplier reference.
-- Composite unique key on suppliers lets purchase_orders reference (supplier, org) together,
-- so a PO can only point at a supplier of its own organization (docs/04-DATABASE.md §5).
-- Pre-check: no existing purchase_orders row was orphaned by this FK (verified before adding).

ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_id_org_uq" UNIQUE ("id", "organization_id");

ALTER TABLE "purchase_orders"
  ADD CONSTRAINT "purchase_orders_supplier_fk"
  FOREIGN KEY ("supplier_id", "organization_id")
  REFERENCES "suppliers" ("id", "organization_id");
