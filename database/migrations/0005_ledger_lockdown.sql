-- SEC-15: Enforce append-only ledger for stock movements
-- Prevent API user from updating or deleting existing movements.
-- The role itself is created outside migrations (it holds credentials).
-- If the role does not exist yet (fresh DB), the grants are skipped with a
-- WARNING; create api_user and re-run these two statements before relying on SEC-15.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'api_user') THEN
    REVOKE UPDATE, DELETE ON TABLE stock_movements FROM api_user;
    GRANT SELECT, INSERT ON TABLE stock_movements TO api_user;
  ELSE
    RAISE WARNING 'SEC-15: role api_user not found; stock_movements grants skipped';
  END IF;
END
$$;
