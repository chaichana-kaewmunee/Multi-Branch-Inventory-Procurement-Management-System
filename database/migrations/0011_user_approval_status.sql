ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "status" varchar(20) NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS "approved_by" uuid REFERENCES "users"("id"),
  ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_status_check'
  ) THEN
    ALTER TABLE "users"
      ADD CONSTRAINT "users_status_check" CHECK ("status" IN ('pending', 'active', 'rejected'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "users_status_idx" ON "users" ("status");
