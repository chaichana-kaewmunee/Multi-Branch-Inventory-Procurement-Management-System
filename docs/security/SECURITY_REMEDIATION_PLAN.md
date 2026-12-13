# StockFlow Security Remediation Plan

## 1. Phase 0 — Repository Baseline

- **Branch:** `main`
- **HEAD Commit:** `7094968a400d7db4615a743106dd9d1dba5e96ac` (`security: override esbuild to ^0.25.12 (0 bun audit vulnerabilities) and add umask 077 to backup-db.sh`)
- **Existing Uncommitted Changes (Preserved):**
  - `M database/migrations/meta/_journal.json`
  - `?? database/migrations/0013_pending_user_org_binding.sql` (adds `users.pending_organization_id` FK to `organizations(id)`)
  - `?? THREAT-MODEL.md`
- **Baseline Verification:**
  - `bun run typecheck`: PASS
  - `bun run lint`: PASS (`apps/api` + `apps/web`)
  - `bun run test:unit`: PASS (4 files, 19 tests)
  - `bun run build`: PASS (`apps/web` + `apps/api`)
  - `bun run test:integration`: Requires live PostgreSQL outside sandbox (will be run in Phase 6)

---

## 2. Deduplicated Root-Cause Map (All 28 Findings)

| Phase | Findings | Root Cause | Target Files |
| :---: | :--- | :--- | :--- |
| **Phase 1** | F1, F2 | Global pending users lack organization binding (`listUsers`, `approveUser`, `rejectUser`) | `database/src/schema/index.ts`, `database/migrations/0013_pending_user_org_binding.sql`, `apps/api/src/auth/service.ts`, `apps/api/src/routes/auth.ts`, `apps/api/src/routes/users.ts`, `apps/web/src/pages/RegisterPage.tsx` |
| **Phase 1** | F3, F12 | Nginx overwrites client IP with Caddy IP (global 10-req auth DoS); `clientIp()` unconditionally trusts `X-Real-IP`/`X-Forwarded-For` | `infra/docker/nginx.conf`, `infra/docker/Caddyfile`, `apps/api/src/routes/auth.ts`, `apps/api/src/config.ts` |
| **Phase 2** | F4, F5, F13 | Empty `user_branch_access` fails open to org-wide read access in `resolveAllowedWarehouseIds` & `GET /inventory/transfers`; `approveUser` creates zero-branch staff | `apps/api/src/auth/rbac.ts`, `apps/api/src/routes/transfers.ts`, `apps/api/src/routes/users.ts`, `apps/api/src/auth/service.ts` |
| **Phase 2** | F11 | `GET /api/v1/audit-logs` ignores caller branch scope | `apps/api/src/routes/audit.ts` |
| **Phase 2** | F14, F15 | `PATCH /api/v1/users/members/:membershipId` omits target branch-scope check and fails open when non-owner caller has 0 branches | `apps/api/src/routes/users.ts` |
| **Phase 3** | F7, F8, F10 | Transfer dispatch ignores inactive destination warehouse; product/warehouse deactivation ignores dispatched transfers, stranding stock | `apps/api/src/inventory/transfer.ts`, `apps/api/src/catalog/service.ts` |
| **Phase 3** | F9 | `createStockCount` and `recordStockCountItems` return `fail(...)` inside `db.transaction` after writes, committing partial mutations without audit logs | `apps/api/src/inventory/stock-count-service.ts` |
| **Phase 3** | F22 | `TransferService.create` omits tenant ownership check on `items[].unitId` | `apps/api/src/inventory/transfer.ts` |
| **Phase 3** | F23 | PO, GRN, adjustment, and stock-count creation bypass product/warehouse active flags; `postGoodsReceipt` lets inactive errors bubble as 500 | `apps/api/src/procurement/purchase-order-service.ts`, `apps/api/src/procurement/goods-receipt-service.ts`, `apps/api/src/inventory/adjustment.ts`, `apps/api/src/inventory/stock-count-service.ts` |
| **Phase 3** | F24 | Last-owner check in `PATCH /api/v1/users/members/:membershipId` runs outside transaction without lock or active-membership filter | `apps/api/src/routes/users.ts` |
| **Phase 4** | F6, F19, F20 | Global per-account lockout enables indefinite third-party DoS and differential 429 email enumeration | `apps/api/src/auth/service.ts`, `apps/api/src/routes/auth.ts`, `apps/api/src/routes/users.ts` |
| **Phase 4** | F18 | `POST /api/v1/auth/register` distinguishes existing emails via 422 vs 201 | `apps/api/src/auth/service.ts`, `apps/api/src/routes/auth.ts` |
| **Phase 4** | F21 | Concurrent login TOCTOU race bypasses 5-attempt lockout threshold and allows post-lockout session issuance | `apps/api/src/auth/service.ts` |
| **Phase 5** | F16 | `docker-compose.yml` publishes `web:80` on `0.0.0.0:5173` over cleartext HTTP | `docker-compose.yml` |
| **Phase 5** | F17 | `.github/workflows/ci.yml` omits `permissions`, `persist-credentials: false`, and full SHA pinning | `.github/workflows/ci.yml` |
| **Phase 5** | F25 | `csvCell()` omits leading whitespace/LF/ASCII control characters before formula triggers | `apps/web/src/lib/csv.ts`, `apps/api/src/reports/service.ts` |
| **Phase 5** | F26, F27, F28 | Singleton React Query cache not cleared on HTTP 401, user switch, login, or org switch | `apps/web/src/main.tsx`, `apps/web/src/lib/api.ts`, `apps/web/src/pages/LoginPage.tsx`, `apps/web/src/components/layout/OrgSwitcher.tsx` |

---

## 3. Recommended Commit Boundaries

1. **Commit 1 (Phase 1):** Tenant-bind pending registrations (`pending_organization_id`) and fix Caddy/Nginx client IP forwarding + trusted-proxy enforcement.
2. **Commit 2 (Phase 2):** Explicit org-wide RBAC flag, fail-closed zero-branch scope, branch-scoped member management, approval branch inheritance, and audit-log scoping.
3. **Commit 3 (Phase 3):** Transfer/deactivation lifecycle invariants, atomic stock-count transactions, `unitId` tenant check, active entity validation, and transactional last-owner lock.
4. **Commit 4 (Phase 4):** IP-scoped/recoverable lockout, uniform login/register anti-enumeration responses, and atomic concurrent-login lockout enforcement.
5. **Commit 5 (Phase 5):** Loopback-bound web port in Docker Compose, least-privilege SHA-pinned CI workflow, hardened CSV formula neutralization, and React Query cache clearing.
6. **Commit 6 (Phase 6):** Security regression tests and final remediation documentation (`SECURITY_REMEDIATION_REPORT.md`, `SECURITY_REGRESSION_MATRIX.md`).
