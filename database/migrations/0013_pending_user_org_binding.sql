-- SEC (audit 2025): bind a pending registration to the organization that must approve it.
-- Before this column existed every pending account was visible to, and could be approved or
-- rejected by, any org admin on the platform (cross-tenant hijack / rejection).
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "pending_organization_id" uuid REFERENCES "organizations"("id");

-- Accounts that were already pending when this migration runs have no binding. Leaving them
-- globally visible re-creates the hole, so mark them rejected; they can simply register again.
UPDATE "users"
  SET "status" = 'rejected'
  WHERE "status" = 'pending' AND "pending_organization_id" IS NULL;

CREATE INDEX IF NOT EXISTS "users_pending_org_idx" ON "users" ("pending_organization_id")
  WHERE "status" = 'pending';
