-- Immutability triggers for append-only audit & history tables
CREATE OR REPLACE FUNCTION prevent_immutable_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; % is prohibited', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_logs_immutable ON audit_logs;
CREATE TRIGGER audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS stock_transfer_events_immutable ON stock_transfer_events;
CREATE TRIGGER stock_transfer_events_immutable
  BEFORE UPDATE OR DELETE ON stock_transfer_events
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS goods_receipt_items_immutable ON goods_receipt_items;
CREATE TRIGGER goods_receipt_items_immutable
  BEFORE UPDATE OR DELETE ON goods_receipt_items
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

-- Prevent duplicate (stock_count_id, product_id) rows
CREATE UNIQUE INDEX IF NOT EXISTS stock_count_items_count_product_uq
  ON stock_count_items (stock_count_id, product_id);

-- Enforce least-privilege on api_user if role exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'api_user') THEN
    REVOKE UPDATE, DELETE ON TABLE audit_logs FROM api_user;
    REVOKE UPDATE, DELETE ON TABLE stock_transfer_events FROM api_user;
    REVOKE UPDATE, DELETE ON TABLE goods_receipt_items FROM api_user;
  END IF;
END $$;
