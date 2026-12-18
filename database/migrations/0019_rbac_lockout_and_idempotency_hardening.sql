-- 0019: Architectural hardening for RBAC tenant integrity, persistent IP-scoped lockouts, and actor-scoped idempotency

CREATE TABLE IF NOT EXISTS auth_login_attempts (
  email varchar(255) NOT NULL,
  client_ip varchar(64) NOT NULL,
  failed_count integer NOT NULL DEFAULT 1,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  PRIMARY KEY (email, client_ip),
  CONSTRAINT auth_login_attempts_failed_count_pos_ck CHECK (failed_count >= 1)
);

CREATE INDEX IF NOT EXISTS auth_login_attempts_locked_until_idx
  ON auth_login_attempts (locked_until);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'api_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE auth_login_attempts TO api_user;
  END IF;
END
$$;

ALTER TABLE idempotency_keys
  ADD COLUMN IF NOT EXISTS actor_id uuid;

ALTER TABLE user_branch_access
  ADD CONSTRAINT user_branch_access_membership_fk
    FOREIGN KEY (membership_id) REFERENCES memberships (id) ON DELETE CASCADE,
  ADD CONSTRAINT user_branch_access_branch_fk
    FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE;

CREATE OR REPLACE FUNCTION enforce_user_branch_access_same_org()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  membership_org uuid;
  branch_org uuid;
BEGIN
  SELECT organization_id INTO membership_org FROM memberships WHERE id = NEW.membership_id;
  SELECT organization_id INTO branch_org FROM branches WHERE id = NEW.branch_id;
  IF membership_org IS NULL OR branch_org IS NULL OR membership_org <> branch_org THEN
    RAISE EXCEPTION 'user_branch_access cross-organization assignment rejected (membership %, branch %)',
      NEW.membership_id, NEW.branch_id
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_branch_access_same_org_trg ON user_branch_access;
CREATE TRIGGER user_branch_access_same_org_trg
BEFORE INSERT OR UPDATE ON user_branch_access
FOR EACH ROW EXECUTE FUNCTION enforce_user_branch_access_same_org();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM stock_movements WHERE unit_cost IS NULL) THEN
    ALTER TABLE stock_movements VALIDATE CONSTRAINT stock_movements_unit_cost_required_ck;
  END IF;
END
$$;
