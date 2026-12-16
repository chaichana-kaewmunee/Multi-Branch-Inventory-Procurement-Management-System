ALTER TABLE stock_balances
  ADD COLUMN unit_cost numeric(21, 6);

UPDATE stock_balances AS balance
SET unit_cost = product.unit_cost
FROM products AS product
WHERE product.organization_id = balance.organization_id
  AND product.id = balance.product_id;

ALTER TABLE stock_balances
  ADD CONSTRAINT stock_balances_unit_cost_nonneg_ck
    CHECK (unit_cost IS NULL OR unit_cost >= 0),
  ADD CONSTRAINT stock_balances_positive_quantity_cost_ck
    CHECK (quantity = 0 OR unit_cost IS NOT NULL);

ALTER TABLE stock_movements
  ADD COLUMN unit_cost numeric(21, 6),
  ADD CONSTRAINT stock_movements_unit_cost_nonneg_ck
    CHECK (unit_cost IS NULL OR unit_cost >= 0),
  ADD CONSTRAINT stock_movements_unit_cost_required_ck
    CHECK (unit_cost IS NOT NULL) NOT VALID;

ALTER TABLE products
  ADD CONSTRAINT products_unit_cost_nonneg_ck
    CHECK (unit_cost >= 0);

ALTER TABLE idempotency_keys
  ADD COLUMN expires_at timestamptz;

UPDATE idempotency_keys
SET expires_at = created_at + interval '30 days';

ALTER TABLE idempotency_keys
  ALTER COLUMN expires_at SET DEFAULT now() + interval '30 days',
  ALTER COLUMN expires_at SET NOT NULL,
  ADD CONSTRAINT idempotency_keys_expiry_after_creation_ck
    CHECK (expires_at > created_at);

CREATE INDEX idempotency_keys_expires_at_idx
  ON idempotency_keys (expires_at);

ALTER TABLE product_categories
  ADD CONSTRAINT product_categories_org_id_uq UNIQUE (organization_id, id);

ALTER TABLE purchase_orders
  ADD CONSTRAINT purchase_orders_org_id_warehouse_uq UNIQUE (organization_id, id, warehouse_id);

ALTER TABLE purchase_order_items
  ADD CONSTRAINT purchase_order_items_org_id_product_uq UNIQUE (organization_id, id, product_id);

ALTER TABLE inventory_adjustments
  ADD CONSTRAINT inventory_adjustments_org_id_uq UNIQUE (organization_id, id);

ALTER TABLE stock_counts
  ADD CONSTRAINT stock_counts_org_id_uq UNIQUE (organization_id, id);

ALTER TABLE product_categories
  ADD CONSTRAINT product_categories_organization_fk
    FOREIGN KEY (organization_id) REFERENCES organizations (id),
  ADD CONSTRAINT product_categories_parent_org_fk
    FOREIGN KEY (organization_id, parent_id)
    REFERENCES product_categories (organization_id, id);

ALTER TABLE products
  ADD CONSTRAINT products_category_org_fk
    FOREIGN KEY (organization_id, category_id)
    REFERENCES product_categories (organization_id, id);

ALTER TABLE warehouse_locations
  ADD CONSTRAINT warehouse_locations_warehouse_org_fk
    FOREIGN KEY (organization_id, warehouse_id)
    REFERENCES warehouses (organization_id, id);

ALTER TABLE suppliers
  ADD CONSTRAINT suppliers_organization_fk
    FOREIGN KEY (organization_id) REFERENCES organizations (id);

ALTER TABLE inventory_adjustments
  ADD CONSTRAINT inventory_adjustments_organization_fk
    FOREIGN KEY (organization_id) REFERENCES organizations (id),
  ADD CONSTRAINT inventory_adjustments_warehouse_org_fk
    FOREIGN KEY (organization_id, warehouse_id)
    REFERENCES warehouses (organization_id, id);

ALTER TABLE inventory_adjustment_items
  ADD CONSTRAINT inventory_adjustment_items_adjustment_org_fk
    FOREIGN KEY (organization_id, adjustment_id)
    REFERENCES inventory_adjustments (organization_id, id),
  ADD CONSTRAINT inventory_adjustment_items_product_org_fk
    FOREIGN KEY (organization_id, product_id)
    REFERENCES products (organization_id, id),
  ADD CONSTRAINT inventory_adjustment_items_quantity_nonzero_ck
    CHECK (quantity_change <> 0);

ALTER TABLE stock_counts
  ADD CONSTRAINT stock_counts_organization_fk
    FOREIGN KEY (organization_id) REFERENCES organizations (id),
  ADD CONSTRAINT stock_counts_warehouse_org_fk
    FOREIGN KEY (organization_id, warehouse_id)
    REFERENCES warehouses (organization_id, id);

ALTER TABLE stock_count_items
  ADD CONSTRAINT stock_count_items_count_org_fk
    FOREIGN KEY (organization_id, stock_count_id)
    REFERENCES stock_counts (organization_id, id),
  ADD CONSTRAINT stock_count_items_product_org_fk
    FOREIGN KEY (organization_id, product_id)
    REFERENCES products (organization_id, id),
  ADD CONSTRAINT stock_count_items_counted_nonneg_ck
    CHECK (counted_quantity >= 0);

ALTER TABLE purchase_orders
  ADD CONSTRAINT purchase_orders_organization_fk
    FOREIGN KEY (organization_id) REFERENCES organizations (id),
  ADD CONSTRAINT purchase_orders_warehouse_org_fk
    FOREIGN KEY (organization_id, warehouse_id)
    REFERENCES warehouses (organization_id, id);

ALTER TABLE purchase_order_items
  ADD CONSTRAINT purchase_order_items_product_org_fk
    FOREIGN KEY (organization_id, product_id)
    REFERENCES products (organization_id, id),
  ADD CONSTRAINT purchase_order_items_received_lte_qty_ck
    CHECK (received_quantity <= quantity);

ALTER TABLE goods_receipts
  ADD CONSTRAINT goods_receipts_po_warehouse_org_fk
    FOREIGN KEY (organization_id, purchase_order_id, warehouse_id)
    REFERENCES purchase_orders (organization_id, id, warehouse_id),
  ADD CONSTRAINT goods_receipts_warehouse_org_fk
    FOREIGN KEY (organization_id, warehouse_id)
    REFERENCES warehouses (organization_id, id);

ALTER TABLE goods_receipt_items
  ADD CONSTRAINT goods_receipt_items_product_poi_fk
    FOREIGN KEY (organization_id, purchase_order_item_id, product_id)
    REFERENCES purchase_order_items (organization_id, id, product_id),
  ADD CONSTRAINT goods_receipt_items_damaged_lte_qty_ck
    CHECK (damaged_quantity <= quantity);

ALTER TABLE stock_transfer_items
  ADD CONSTRAINT stock_transfer_items_quantity_positive_ck
    CHECK (quantity > 0);
