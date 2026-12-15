ALTER TABLE branches
  ADD CONSTRAINT branches_org_id_uq UNIQUE (organization_id, id);

ALTER TABLE product_units
  ADD CONSTRAINT product_units_org_id_uq UNIQUE (organization_id, id);

ALTER TABLE products
  ADD CONSTRAINT products_org_id_uq UNIQUE (organization_id, id),
  ADD CONSTRAINT products_org_id_unit_uq UNIQUE (organization_id, id, unit_id);

-- Preserve legacy cross-organization unit references while enforcing new writes.
ALTER TABLE products
  ADD CONSTRAINT products_unit_org_fk
  FOREIGN KEY (organization_id, unit_id) REFERENCES product_units (organization_id, id)
  NOT VALID;

ALTER TABLE warehouses
  ADD CONSTRAINT warehouses_org_id_uq UNIQUE (organization_id, id);

ALTER TABLE stock_transfers
  ADD CONSTRAINT stock_transfers_org_id_uq UNIQUE (organization_id, id);

ALTER TABLE branches
  ADD CONSTRAINT branches_organization_fk
  FOREIGN KEY (organization_id) REFERENCES organizations (id);

ALTER TABLE product_units
  ADD CONSTRAINT product_units_organization_fk
  FOREIGN KEY (organization_id) REFERENCES organizations (id);

ALTER TABLE products
  ADD CONSTRAINT products_organization_fk
  FOREIGN KEY (organization_id) REFERENCES organizations (id);

ALTER TABLE warehouses
  ADD CONSTRAINT warehouses_organization_fk
  FOREIGN KEY (organization_id) REFERENCES organizations (id),
  ADD CONSTRAINT warehouses_branch_org_fk
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id);

ALTER TABLE stock_balances
  ADD CONSTRAINT stock_balances_organization_fk
  FOREIGN KEY (organization_id) REFERENCES organizations (id),
  ADD CONSTRAINT stock_balances_warehouse_org_fk
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses (organization_id, id),
  ADD CONSTRAINT stock_balances_product_org_fk
  FOREIGN KEY (organization_id, product_id) REFERENCES products (organization_id, id);

ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_organization_fk
  FOREIGN KEY (organization_id) REFERENCES organizations (id),
  ADD CONSTRAINT stock_movements_warehouse_org_fk
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses (organization_id, id),
  ADD CONSTRAINT stock_movements_product_org_fk
  FOREIGN KEY (organization_id, product_id) REFERENCES products (organization_id, id);

ALTER TABLE stock_transfers
  ADD CONSTRAINT stock_transfers_organization_fk
  FOREIGN KEY (organization_id) REFERENCES organizations (id),
  ADD CONSTRAINT stock_transfers_source_warehouse_org_fk
  FOREIGN KEY (organization_id, source_warehouse_id) REFERENCES warehouses (organization_id, id),
  ADD CONSTRAINT stock_transfers_destination_warehouse_org_fk
  FOREIGN KEY (organization_id, destination_warehouse_id) REFERENCES warehouses (organization_id, id);

ALTER TABLE stock_transfer_items
  ADD CONSTRAINT stock_transfer_items_organization_fk
  FOREIGN KEY (organization_id) REFERENCES organizations (id),
  ADD CONSTRAINT stock_transfer_items_transfer_org_fk
  FOREIGN KEY (organization_id, stock_transfer_id) REFERENCES stock_transfers (organization_id, id),
  ADD CONSTRAINT stock_transfer_items_product_unit_org_fk
  FOREIGN KEY (organization_id, product_id, unit_id) REFERENCES products (organization_id, id, unit_id),
  ADD CONSTRAINT stock_transfer_items_unit_org_fk
  FOREIGN KEY (organization_id, unit_id) REFERENCES product_units (organization_id, id);

ALTER TABLE stock_transfer_events
  ADD CONSTRAINT stock_transfer_events_organization_fk
  FOREIGN KEY (organization_id) REFERENCES organizations (id),
  ADD CONSTRAINT stock_transfer_events_transfer_org_fk
  FOREIGN KEY (organization_id, stock_transfer_id) REFERENCES stock_transfers (organization_id, id);
