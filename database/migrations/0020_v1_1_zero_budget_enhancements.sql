-- V1.1 Zero-Budget Enhancements:
-- 1) Product variants, image URL, bin location
-- 2) Purchase Requisitions (PR)
-- 3) Quarantine & Supplier Claims
-- 4) Stock Reservations
-- 5) Cycle Count Schedules

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS image_url text,
  ADD COLUMN IF NOT EXISTS variant_attributes jsonb,
  ADD COLUMN IF NOT EXISTS bin_location varchar(100);

CREATE TABLE IF NOT EXISTS purchase_requisitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  warehouse_id uuid NOT NULL,
  document_no varchar(50) NOT NULL,
  status varchar(30) NOT NULL DEFAULT 'draft',
  reason text NOT NULL,
  needed_by_date timestamptz,
  created_by uuid NOT NULL,
  approved_by uuid,
  converted_po_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchase_requisitions_org_docno_uq UNIQUE (organization_id, document_no),
  CONSTRAINT purchase_requisitions_org_id_uq UNIQUE (organization_id, id),
  CONSTRAINT purchase_requisitions_wh_org_fk FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses(organization_id, id)
);

CREATE TABLE IF NOT EXISTS purchase_requisition_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  requisition_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity numeric(18, 3) NOT NULL,
  estimated_unit_cost numeric(18, 4) NOT NULL DEFAULT 0,
  CONSTRAINT pr_items_req_org_fk FOREIGN KEY (organization_id, requisition_id) REFERENCES purchase_requisitions(organization_id, id),
  CONSTRAINT pr_items_product_org_fk FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id)
);

CREATE TABLE IF NOT EXISTS quarantine_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  goods_receipt_id uuid NOT NULL,
  warehouse_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity numeric(18, 3) NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'open',
  notes text,
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quarantine_grn_org_fk FOREIGN KEY (organization_id, goods_receipt_id) REFERENCES goods_receipts(organization_id, id),
  CONSTRAINT quarantine_wh_org_fk FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses(organization_id, id),
  CONSTRAINT quarantine_product_org_fk FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id)
);

CREATE TABLE IF NOT EXISTS stock_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  warehouse_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity numeric(18, 3) NOT NULL,
  reference_type varchar(30) NOT NULL DEFAULT 'manual',
  reference_id uuid,
  notes text,
  status varchar(20) NOT NULL DEFAULT 'active',
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  CONSTRAINT reservations_wh_org_fk FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses(organization_id, id),
  CONSTRAINT reservations_product_org_fk FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id)
);

CREATE TABLE IF NOT EXISTS cycle_count_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  warehouse_id uuid NOT NULL,
  name varchar(200) NOT NULL,
  frequency_days integer NOT NULL,
  next_due_date timestamptz NOT NULL,
  last_run_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cycle_schedules_wh_org_fk FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses(organization_id, id)
);
