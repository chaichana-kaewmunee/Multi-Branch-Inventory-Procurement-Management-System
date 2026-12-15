# StockFlow Security Remediation Report

> Historical verification snapshot. Current test counts and run provenance are maintained in [`../VERIFICATION.md`](../VERIFICATION.md).

## 1. Executive Summary

All 28 findings from the security audit (`FINAL-REPORT.md`, commit `7094968a400d7db4615a743106dd9d1dba5e96ac`) have been independently verified against the source code and remediated across 5 implementation phases:

- **Phase 1 (Tenant Isolation & Proxy IP):** Bound pending registrations to `users.pending_organization_id` (preserving and integrating the existing `0013_pending_user_org_binding.sql` migration), scoped `listUsers`/`approveUser`/`rejectUser` strictly to the caller's organization, configured `ngx_http_realip_module` in `infra/docker/nginx.conf`, and restricted `X-Real-IP`/`X-Forwarded-For` trust to `TRUSTED_PROXIES` in `apps/api/src/auth/http.ts`.
- **Phase 2 (RBAC & Branch Isolation):** Introduced an explicit `isOrgWide` flag on `Access` (true only for the system `owner` role), made `resolveAllowedWarehouseIds` and `GET /inventory/transfers` fail closed (`empty Set` / `[]`) for zero-branch non-org-wide members, enforced branch-scope inheritance/validation on `POST /api/v1/users/:id/approve`, restricted `GET /api/v1/audit-logs` to org-wide callers, and hardened `PATCH /api/v1/users/members/:membershipId` against zero-branch and out-of-scope member modifications.
- **Phase 3 (Inventory & Transaction Integrity):** Added active warehouse/product validation and `unitId` tenant ownership checks to `TransferService.create`/`dispatch`, blocked `deactivateProduct`/`deactivateWarehouse` while `dispatched` transfers are in transit, moved all validation before writes in `createStockCount`/`recordStockCountItems` so partial commits cannot skip `auditService.log`, added active entity checks to PO/GRN/adjustment creation (mapping `InactiveProductError`/`InactiveWarehouseError` to `409` in `postGoodsReceipt`), and moved last-owner checks inside `db.transaction()` with `FOR UPDATE` locking and `memberships.status = 'active'`.
- **Phase 4 (Authentication Hardening):** Scoped per-account login lockout to `(email, trustedClientIp)` with an owner-only `POST /api/v1/users/:id/unlock` recovery route, returned uniform `202 Accepted` on `POST /api/v1/auth/register` and uniform `401` (after dummy Argon2id) on locked logins, and added an atomic conditional `locked_until` check before resetting lockout and issuing a session.
- **Phase 5 (Infrastructure & Frontend):** Bound `web` in `docker-compose.yml` to `127.0.0.1:5173:80` and passed `TRUSTED_PROXIES` to `api`, added least-privilege `permissions: { contents: read }`, `persist-credentials: false`, and full 40-char commit SHA pinning to `.github/workflows/ci.yml`, expanded `csvCell()` to neutralize leading whitespace/LF/ASCII control characters, and cleared React Query cache on 401/user-switch (`main.tsx`), login (`LoginPage.tsx`), and org switch (`OrgSwitcher.tsx`).

## 2. Verification Evidence (Verified on `main`, 2026-12-14)

| Check | Command | Result |
| :--- | :--- | :--- |
| TypeScript typecheck | `bun run typecheck` | PASS |
| ESLint (`apps/api` + `apps/web`) | `bun run lint` | PASS |
| Dependency Security Audit | `bun audit --audit-level=high` | PASS (0 Critical / 0 High) |
| Unit tests (incl. trusted proxy, config, headers, security regressions) | `bun run test:unit` | PASS (7 files, 49 tests) |
| Full Integration tests (PostgreSQL 17, incl. security & concurrency invariants) | `bun run test:integration` | PASS (26 files, 125 tests) |
| Playwright E2E tests | `bunx playwright test --workers=1` | PASS (5 files, 6 tests) |
| Production build (`apps/web` + `apps/api`) | `bun run build` | PASS |
| Clean Empty DB Migration (`0000`–`0014`) | `bun run db:migrate` (PostgreSQL 17) | PASS (14/14 applied, stock movement immutability trigger applied) |
| Verification Security Re-Audit (12 modified units) | Post-remediation multi-agent re-audit | PASS (0 findings) |
| GitHub Actions CI (`verify`, `integration`, `e2e`, `docker`) | `.github/workflows/ci.yml` | PASS (4/4 jobs green) |

## 3. Production Operator Notes (Pre-Deployment Checklist)

All code-level remediation items, UI registration updates (`RegisterPage.tsx` org code field), full integration/E2E suites, and verification re-audit have been completed and merged to `main`. Before deploying to a public production VPS, operators must still configure environment-specific controls:

1. **Secrets & Proxy Trust:** Set strong production values for `SESSION_SECRET`, `POSTGRES_PASSWORD`, `API_DB_PASSWORD`, and `TRUSTED_PROXIES` (matching the Caddy/Nginx reverse-proxy CIDR).
2. **Demo Seed Guard:** `database/src/seed-demo.ts` fails closed when `NODE_ENV=production` (unless `ALLOW_DEMO_SEED=true` is explicitly set on an isolated demo instance).
3. **Production Backups & Email:** Wire `scripts/backup-db.sh` to host cron/systemd + off-site storage and verify `RESEND_API_KEY` delivery on the target domain.
