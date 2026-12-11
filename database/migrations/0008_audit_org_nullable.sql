-- BR-026: auth events (login, logout, session revoke) have no organization
-- when the user has no active org, so audit_logs.organization_id must allow NULL.
-- Tenant reads must always filter by organization_id = $org; NULL rows never match.
ALTER TABLE "audit_logs" ALTER COLUMN "organization_id" DROP NOT NULL;
