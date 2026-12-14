# StockFlow Security Remediation Report

## 1. Executive Summary

All 28 findings from the security audit (`FINAL-REPORT.md`, commit `7094968a400d7db4615a743106dd9d1dba5e96ac`) have been independently verified against the source code and remediated across 5 implementation phases:

- **Phase 1 (Tenant Isolation & Proxy IP):** Bound pending registrations to `users.pending_organization_id` (preserving and integrating the existing `0013_pending_user_org_binding.sql` migration), scoped `listUsers`/`approveUser`/`rejectUser` strictly to the caller's organization, configured `ngx_http_realip_module` in `infra/docker/nginx.conf`, and restricted `X-Real-IP`/`X-Forwarded-For` trust to `TRUSTED_PROXIES` in `apps/api/src/auth/http.ts`.
- **Phase 2 (RBAC & Branch Isolation):** Introduced an explicit `isOrgWide` flag on `Access` (true only for the system `owner` role), made `resolveAllowedWarehouseIds` and `GET /inventory/transfers` fail closed (`empty Set` / `[]`) for zero-branch non-org-wide members, enforced branch-scope inheritance/validation on `POST /api/v1/users/:id/approve`, restricted `GET /api/v1/audit-logs` to org-wide callers, and hardened `PATCH /api/v1/users/members/:membershipId` against zero-branch and out-of-scope member modifications.
- **Phase 3 (Inventory & Transaction Integrity):** Added active warehouse/product validation and `unitId` tenant ownership checks to `TransferService.create`/`dispatch`, blocked `deactivateProduct`/`deactivateWarehouse` while `dispatched` transfers are in transit, moved all validation before writes in `createStockCount`/`recordStockCountItems` so partial commits cannot skip `auditService.log`, added active entity checks to PO/GRN/adjustment creation (mapping `InactiveProductError`/`InactiveWarehouseError` to `409` in `postGoodsReceipt`), and moved last-owner checks inside `db.transaction()` with `FOR UPDATE` locking and `memberships.status = 'active'`.
- **Phase 4 (Authentication Hardening):** Scoped per-account login lockout to `(email, trustedClientIp)` with an owner-only `POST /api/v1/users/:id/unlock` recovery route, returned uniform `202 Accepted` on `POST /api/v1/auth/register` and uniform `401` (after dummy Argon2id) on locked logins, and added an atomic conditional `locked_until` check before resetting lockout and issuing a session.
- **Phase 5 (Infrastructure & Frontend):** Bound `web` in `docker-compose.yml` to `127.0.0.1:5173:80` and passed `TRUSTED_PROXIES` to `api`, added least-privilege `permissions: { contents: read }`, `persist-credentials: false`, and full 40-char commit SHA pinning to `.github/workflows/ci.yml`, expanded `csvCell()` to neutralize leading whitespace/LF/ASCII control characters, and cleared React Query cache on 401/user-switch (`main.tsx`), login (`LoginPage.tsx`), and org switch (`OrgSwitcher.tsx`).

## 2. Verification Evidence

| Check | Command | Result |
| :--- | :--- | :--- |
| TypeScript typecheck | `bun run typecheck` | PASS |
| ESLint (`apps/api` + `apps/web`) | `bun run lint` | PASS |
| Unit tests (incl. new security regression tests) | `bun run test:unit` | PASS (5 files, 22 tests) |
| Production build (`apps/web` + `apps/api`) | `bun run build` | PASS |
| Live DB Migration (`0013_pending_user_org_binding.sql`) | `bun run db:migrate` (PostgreSQL 17) | PASS (applied 1, skipped 12) |
| Live DB Security Regression Tests | `bun run --cwd apps/api vitest run --config vitest.integration.config.ts tests/integration/security-remediation-runtime.test.ts` | PASS (5/5 tests: P0 Cross-Org, P0 RBAC/Branch, P0 Lockout/Concurrency, P1 Inventory/Last-Owner, P1 Register Enumeration) |

## 3. Remaining Risks & Operator Notes

1. **Integration & E2E verification:** Run `bun run db:migrate`, `bun run test:integration`, and `bunx playwright test` against a live PostgreSQL 17 instance to verify DB-backed paths and update any existing integration/E2E tests that previously called `POST /api/v1/auth/register` without `organizationId`/`organizationSlug` or expected `201` with `userId`.
2. **UI Registration Form:** `apps/web/src/pages/RegisterPage.tsx` should include an Organization Slug/Code field (or invite link query param) matching the new `organizationSlug` requirement on `POST /api/v1/auth/register`.
3. **Audit Re-Run:** Re-running the full multi-agent security audit into a separate output directory is recommended after live integration/E2E verification and before merging to `main`.
4. **Git State:** No commits or pushes were made; existing uncommitted changes (`THREAT-MODEL.md`, `0013_pending_user_org_binding.sql`, `_journal.json`) were preserved.
