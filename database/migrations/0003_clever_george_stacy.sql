ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_quantity_nonneg_ck" CHECK ("stock_balances"."quantity" >= 0);--> statement-breakpoint
-- ODR-06: stock ledger is append-only. Corrections are new movements, never UPDATE/DELETE.
CREATE OR REPLACE FUNCTION stock_movements_block_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'stock_movements is append-only';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER stock_movements_append_only
  BEFORE UPDATE OR DELETE ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION stock_movements_block_mutation();