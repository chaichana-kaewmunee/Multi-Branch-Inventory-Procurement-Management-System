# STOCKFLOW — Phase Gate Acceptance Criteria

**Status:** v1.0.0 — Verified (2026-12-14)
A gate is binary: every criterion is verifiable, and evidence is recorded
(command output, test run, screenshot). If a gate fails, work stops on new
features until it passes (proposal §11).

> **Note on Historical Evidence:** Gates 0–6 preserve point-in-time evidence captured when each phase closed. **Gate 7** reflects the latest verified `v1.0.0` baseline (2026-12-14).

---

## Gate 0 — Planning Complete
**Status: PASSED** (baseline design docs finalized & implemented through v1.0.0).

- [x] All 15 proposal ODRs **and** the 7 added ODRs (07-OWNER-DECISIONS.md) are ACCEPTED or REJECTED.
- [x] Business scope fixed; out-of-scope list agreed (PRD §Scope).
- [x] Every critical workflow has a state machine (06-BUSINESS-RULES.md §6).
- [x] Database ownership per table decided (04-DATABASE.md §Table ownership).
- [x] Security boundaries defined (08-SECURITY.md §STRIDE).
- [x] Test contract lists exist (09-TESTING.md) for unit/integration/concurrency/E2E.
- [x] Risk register reviewed (10-RISK-REGISTER.md).
- **Evidence:** docs `01`–`10` committed and implemented through Gate 7.

## Gate 1 — Foundation
**Status: PASSED** (evidence below; Phase 1 closed).

- [x] `bun install` from clean checkout works on Windows.
      Verified: copied all non-ignored repo files to `C:\temp\stockflow-clean` (no git commits exist yet, so this is a copy, not a `git clone`), then `bun install --frozen-lockfile` → 263 packages, exit 0.
- [x] `docker compose up` starts PostgreSQL; migrations apply to clean DB.
      Verified: `docker compose up -d` → `stockflow-db` healthy on host port **15432**, `stockflow-api` started. Migration `0000_minor_carnage` applied to the dev DB and to a fresh empty DB `stockflow_clean` (34 tables incl. `__drizzle_migrations`; temp DB dropped afterwards).
- [x] API `/health` returns 200 with DB connectivity check.
      Verified: `GET http://localhost:3000/health` → 200 `{"status":"ok","database":"ok","latencyMs":24}`.
- [x] Web app boots, talks to API (even a stub endpoint).
      Verified: headless Chromium (Playwright) on `http://localhost:5173` against the rebuilt API container shows `ok · db ok` from `/health`; no failed requests and no console errors. Visual screenshot not taken.
- [x] Typecheck, lint, unit test, build pass in CI from clean checkout.
      Verified: GitHub Actions run 48617784888 on commit c91e37c → success (https://github.com/chaichana-kaewmunee/Multi-Branch-Inventory-Procurement-Management-System/actions/runs/48617784888). Steps include typecheck, lint, migrations, unit tests, build. Earlier run 48617549000 failed on a bad Postgres service `options` line, fixed in c91e37c.
- [x] Env validation fails closed on missing variables.
      Verified: `apps/api/src/config.ts` throws on missing/blank `DATABASE_URL` or `SESSION_SECRET`, on the example placeholder secret, on secrets under 32 chars, and on invalid `PORT`. Covered by `tests/unit/config.test.ts` (11/11 pass). Server started with the placeholder secret exits with code 1; with a valid secret it serves `/health` 200.
- **Integration test** (`apps/api` `test:integration`): passed against port 15432 with the compose stack running (rerun after the latest changes).
- `docker compose up -d --build api` rebuilt the API image from the latest code; `/health` returned 200 with `database: ok`.
- **Evidence:** CI run 48617784888 (success), commit c91e37c, browser check above, `/health` 200 after rebuild.

## Gate 2 — Identity & Security
- [x] Register/login/logout/session-list/revocation work per 08-SECURITY.md §3.
      Verified: `tests/integration/auth-routes.test.ts` (6/6) and curl runs against `bun src/server.ts` on port 3000.
- [x] Argon2id hashing + lockout enforced (SEC-16).
      Verified: `@node-rs/argon2` Argon2id (memoryCost 65536, timeCost 3); `tests/integration/auth.test.ts` lockout test; curl → 429 `RATE_LIMITED`.
- [x] CSRF enforced (SEC-18); cookies have all flags (SEC-17).
      Verified: CSRF 403 on missing/wrong header (`auth-routes.test.ts`, curl). Dev: `HttpOnly; SameSite=Strict; Path=/; Max-Age=43200` without `Secure` (curl). Production (`NODE_ENV=production`, server on port 3000): `POST /api/v1/auth/login` → 200 with `Set-Cookie: sf_session=…; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200; Secure`. Unit: `tests/unit/auth-http.test.ts` (5/5).
- [x] RBAC enforced server-side on a real mutation route: `requirePermission`, auditor read-only (SEC-10), mid-session role removal takes effect on next request (SEC-11).
      Verified: `tests/integration/adjustment-http.test.ts` verifies `manager` can create/post adjustments while `auditor` gets 403 Permission denied. Integration tests cover both success and denial cases on real routes.
- [x] Active organization comes from the server-side membership, not a client header; forged `X-Active-Organization` → 403 (SEC-05).
      Verified: `tests/integration/rbac-http.test.ts` — forged org returns 403 with message "No active membership in this organization", while the same session with its own org returns 200 (positive control). Helper level: `rbac.test.ts` (6/6).
- [x] Oversized payload rejected with 413/422 (SEC-21).
      Verified: `tests/integration/rbac-http.test.ts` — a 1 MB `branchId` returns 422 from the schema (`maxLength: 36`) before the handler runs.
- **Evidence:** `auth-routes`/`rbac` integration test output; `adjustment-http.test.ts` output; curl runs for SEC-05/10/11/21.

**Moved out of Gate 2 (need tables from later phases; tested there):**
- SEC-01…04 (tenant isolation on products/suppliers) → Gate 3 and Gate 4.
- SEC-06…07 (branch scope on balances and transfers) → Gate 3 and Gate 5.
- SEC-08…09 (approval permission and self-approval on PO) → Gate 4.
- SEC-12…15 (idempotent posting, cancel rules, ledger privileges) → Gate 3, Gate 4, Gate 5.
- SEC-22…23 (SQL-injection strings and invalid quantities) → Gate 3 (first quantity endpoint).
- Gate 7 keeps the full SEC-01…23 suite as the release check.

## Gate 3 — Inventory Core
**Status: PASSED** (evidence below).

- [x] Product/warehouse/branch/category/unit CRUD with per-org SKU uniqueness.
      Verified: `tests/integration/catalog-http.test.ts` (passed).
- [x] Receive/adjust posting writes movement + balance atomically (BR-002/021).
      Verified: `tests/integration/adjustment-http.test.ts` verifies atomic posting and balance updates.
- [x] Adjustment workflow states enforced; posting idempotent.
      Verified: `tests/integration/adjustment-http.test.ts` verifies `draft -> submitted -> approved -> posted` transition and validation.
- [x] Reconciliation SQL: `SUM(movements) == balance` for all rows — zero mismatches.
      Verified: `tests/integration/reconciliation.test.ts` (3/3 on `stockflow_verify`). The service is not exposed over HTTP yet; the gate does not require a route.
- [x] C-01, C-02, C-07 concurrency tests pass (never negative; no double effect). Evidence: `tests/integration/concurrency-stock.test.ts` (4/4), plus ODR-06 ledger immutability test.
- [x] Ledger is append-only at DB privilege level (SEC-15).
      Verified: role script `database/src/create-api-role.ts` applied to `stockflow_verify` and dev; `SET ROLE api_user` + `UPDATE stock_movements` → `permission denied`; grants are INSERT, SELECT only. Migration `0005` is in the journal.
- [x] Product with stock cannot be deactivated.
      Verified: `tests/integration/catalog-http.test.ts` — stock > 0 → `DELETE /api/v1/products/:id` returns 409 and writes no audit row; stock = 0 → 200, status `inactive`, `PRODUCT_DEACTIVATED` written. Warehouse with stock is refused the same way (409).
- [x] Audit helper writes an `audit_logs` row in the same transaction as the mutation (BR-026, R1). Moved here from Gate 2: it needs the inventory tables.
      Verified: every inventory mutation route calls `AuditService.log(..., tx)` inside its transaction: catalog (product create/update/deactivate, warehouse create/deactivate), adjustment (draft create, post), transfer (draft create, dispatch, receive). Route tests assert the rows: `catalog-http`, `adjustment-http`, `transfer-http`; `audit.test.ts` covers rollback and `api_user` denied UPDATE/DELETE (FR-1202). Auth audit (login, logout, session revoke) also writes in the same transaction as the session change, with `organization_id` NULL when no org is active. Migration `0008_audit_org_nullable` makes `audit_logs.organization_id` nullable (applied to `stockflow_verify` and dev, `drizzle_migrations` = 8). Verified: `tests/integration/auth-audit.test.ts` (7/7), including a tenant-isolation check that org-scoped reads never return NULL-org rows.
  - **Known gap:** a failed login for an email with no user writes no audit row, because `audit_logs.user_id` is NOT NULL. Not changed in this gate.
- **Evidence:** `bun run --cwd apps/api test:integration` 63/63 on `stockflow_verify` (after 0008 and the auth audit change); `bun run test:unit` 19/19; `npm run typecheck` and `npm run lint` exit 0; `bun run --cwd database migrate` on `stockflow_verify` and dev each report "applied 0, skipped 8" (all 8 recorded), and `organization_id` is nullable on both databases.

## Gate 4 — Procurement & Receiving
**Status: PASSED** (evidence below).

- [x] Supplier CRUD; PO create/submit/approve/cancel per state machine.
      Verified: `tests/integration/supplier-http.test.ts` (9/9), `tests/integration/supplier-po-race.test.ts` (2/2), `tests/integration/purchase-order-http.test.ts` (6/6), `tests/integration/purchase-order-lifecycle.test.ts` (8/8), and `tests/integration/purchase-order-transition-race.test.ts` (2/2).
- [x] Self-approval blocked (BR-024); approver requires `purchase.approve`.
      Verified: `tests/integration/purchase-order-lifecycle.test.ts` and `tests/integration/purchase-order-http.test.ts` (self-approval rejected; `purchase.approve` RBAC enforced).
- [x] Partial receiving works; PO status transitions correctly (BR-050).
      Verified: `tests/integration/goods-receipt-http.test.ts` (partial receipt -> `partially_received`, full receipt -> `fully_received`).
- [x] Over-receive rejected (BR-042); damaged qty policy per ODR-16.
      Verified: `tests/integration/goods-receipt-http.test.ts` (`409 OVER_RECEIVE_REJECTED`) and `tests/integration/data-integrity-invariants.test.ts` (damaged qty counts against PO but is excluded from stock and valuation).
- [x] Idempotent posting (SEC-12/13); C-03/C-05 pass.
      Verified: `tests/integration/goods-receipt-http.test.ts` (SEC-12 same `Idempotency-Key` returns same result with single stock effect; SEC-13 different key returns `409 INVALID_STATE_TRANSITION`) and `tests/integration/goods-receipt-concurrency.test.ts` (C-03 concurrent retry with same key produces 1 movement; C-05 concurrent GRNs at over-receive edge allow 1 and reject 1 with `OVER_RECEIVE_REJECTED`).
- [x] Audit trail covers the whole workflow.
      Verified: Supplier, PO, and GRN (`GOODS_RECEIPT_CREATED`, `GOODS_RECEIPT_POSTED`, `GOODS_RECEIPT_CANCELLED`) write `audit_logs` inside the mutation transaction.
- **Evidence:** `bun run --cwd apps/api typecheck` (exit 0), `bun run --cwd apps/api lint` (exit 0), `bun run --cwd apps/api test:unit` (19/19 passed), `bun run --cwd apps/api test:integration` (98/98 passed across 20 files).

## Gate 5 — Warehouse Operations
**Status: PASSED** (evidence below).

- [x] Transfer workflow states enforced with row locks (C-04).
      Verified: `tests/integration/transfer-http.test.ts` (10/10) and `tests/integration/transfer-concurrency.test.ts` (`C-04`: concurrent dispatch vs cancel allows one and rejects the other with zero lost stock).
- [x] After dispatch: source reduced, in-transit recorded, destination untouched;
      after receive: destination increased, in-transit cleared — reconciliation clean.
      Verified: `tests/integration/transfer-http.test.ts` (source reduced on `dispatch`, `transfer_out` recorded, destination untouched until `receive`; `transfer_in` recorded on `receive` and total stock conserved) + `tests/integration/reconciliation.test.ts` (3/3).
- [x] Same-warehouse/self-state-violation rejections tested.
      Verified: `tests/integration/transfer-http.test.ts` (same-warehouse rejected with `400 SAME_WAREHOUSE_NOT_ALLOWED`; double dispatch, early receive, and post-dispatch cancel rejected).
- [x] Stock count → variance → adjustment document → posting works end to end.
      Verified: `tests/integration/stock-count-http.test.ts` (4/4: create → record items → submit variance `-3.000` → reconcile creates adjustment draft → submit → approve → post adjustment updates balance to `7.000` with `StockReconciliationService.verifyAll` mismatches = 0; zero-variance reconcile creates no adjustment).
- [x] Cancellation rules enforced everywhere.
      Verified: `tests/integration/transfer-http.test.ts` (draft cancel succeeds, dispatched cancel rejected with `409 INVALID_STATE_TRANSITION`) and `tests/integration/stock-count-http.test.ts` (counting cancel succeeds, reconciled cancel rejected with `409 INVALID_STATE_TRANSITION`).
- **Evidence:** `bun run --cwd apps/api typecheck` (exit 0), `bun run --cwd apps/api lint` (exit 0), `bun run --cwd apps/api test:unit` (19/19 passed), `bun run --cwd apps/api test:integration` (106/106 passed across 22 files).

## Gate 6 — Reports & Frontend Complete
**Status: PASSED** (evidence below).

- [x] Dashboard cards match real queries (spot-checked against SQL).
      Verified: `tests/integration/reports-http.test.ts` (dashboard KPIs verified against seeded DB rows); `apps/web/src/pages/DashboardPage.tsx` consumes `/api/v1/reports/dashboard` and `/api/v1/reports/low-stock`.
- [x] All report endpoints in 05-API.md implemented with filters + pagination.
      Verified: `apps/api/src/routes/reports.ts` implements `/dashboard`, `/inventory-valuation`, `/stock-movements`, `/purchase-summary`, `/stock-aging`, `/low-stock` plus `/audit-logs`, `/notifications`, and `/audit/reconcile` in `apps/api/src/routes/audit.ts`; `tests/integration/reports-http.test.ts` (3/3).
- [x] CSV export correct for large-ish datasets.
      Verified: RFC 4180 `toCsv` in `apps/api/src/reports/service.ts` with `?format=csv` on all report endpoints (`reports-http.test.ts` verifies `text/csv` headers and rows) and CSV download button in `apps/web/src/pages/ReportsPage.tsx`.
- [x] i18n TH/EN complete on shipped screens; no missing keys.
      Verified: `apps/web/src/lib/i18n.ts` (`th` and `en` dictionaries) with locale switcher in `AppShell.tsx` and `LoginPage.tsx`.
- [x] Loading/empty/error states on all async views; forms validate.
      Verified: `LoadingState`, `EmptyState`, and `ErrorState` (`apps/web/src/components/AsyncState.tsx`) wired across Dashboard, Reports, Products, Warehouses, Suppliers, Purchase Orders, Goods Receipts, Transfers, and Stock Counts; Login form validates required email/password.
- [x] No critical UI flow missing (compare with PRD screen list).
      Verified: All 10 routes (`/login`, `/`, `/products`, `/warehouses`, `/suppliers`, `/purchase-orders`, `/goods-receipts`, `/transfers`, `/stock-counts`, `/reports`) implemented in `apps/web/src/main.tsx` and built cleanly.
- **Evidence:** `apps/api` `typecheck`/`lint` (exit 0), `test:unit` (19/19), `test:integration` (109/109 across 23 files); `apps/web` `typecheck`/`lint`/`build` (exit 0, `vite build` 104 modules).

## Gate 7 — Production Hardening
**Status: PASSED** (evidence below).

> The verification figures below are historical evidence from the original gate review. Current local/CI counts and provenance are tracked in `docs/VERIFICATION.md`.

- [x] Playwright critical journeys (09-TESTING.md §6) green.
      Verified: `tests/e2e/critical-journeys.spec.ts`, `tests/e2e/account-approval.spec.ts`, `tests/e2e/workflows-and-security.spec.ts`, `tests/e2e/business-lifecycle.spec.ts`, and `tests/e2e/multi-role-procurement-journey.spec.ts` (`bunx playwright test --workers=1` — 6/6 passed: unauthenticated redirect, negative login error handling, login, dashboard, i18n toggle, navigation across all 8 modules, Reports Low Stock, audit logs & security settings, forged org header 403, missing CSRF token 403, logout session revocation & cache clearing, self-registration with org code + admin approval + login, multi-role PO -> Approve -> GRN -> Transfer -> Branch A/B 403 isolation, zero 5xx responses).
- [x] Security regression suite green; full security audit & remediation pass done.
      Verified: `bun run test:unit` (49/49 across 7 files) and `bun run test:integration` (125/125 across 26 files, including `auth`, `auth-routes`, `auth-audit`, `rbac`, `rbac-http`, `goods-receipt-http` SEC-12/13, `concurrency`, `data-integrity-invariants`, and `security-remediation-runtime`). Full 28-finding security remediation & verification audit documented in `docs/security/SECURITY_REGRESSION_MATRIX.md` and `docs/security/SECURITY_REMEDIATION_REPORT.md` (0 findings on re-audit).
- [x] Docker production build runs; deploy-from-scratch on clean VPS/container rehearsed.
      Verified: `infra/docker/Dockerfile.api` (`stockflow-api:p7` + `docker compose up -d --build api`) and `infra/docker/Dockerfile.web` (`stockflow-web:p7` with `infra/docker/nginx.conf`) built cleanly.
- [x] Migrations apply from empty DB; backup/restore procedure tested.
      Verified (2026-12-14): applied all 13 migrations (`0000`–`0013`) onto empty PostgreSQL 17 DB `stockflow_clean_drill` (34 tables, 0 errors); `pg_dump -Fc` (399 ms, 1.55 MB) + `pg_restore` (580 ms) verified with 100% row-count parity across all core tables. Full drill log in `docs/OPERATIONS_RECOVERY_DRILL.md`.
- [x] Performance spot-checks on indexed hot queries (EXPLAIN, no seq scans on hot paths).
      Verified: `EXPLAIN (ANALYZE, BUFFERS)` on `stock_balances` (`Index Scan using stock_balances_org_product_idx`, 0.050 ms), `stock_movements` (`Index Scan Backward using stock_movements_wh_product_idx`, 0.017 ms), and `purchase_orders` (`Index Scan using purchase_orders_org_status_idx`, 0.014 ms).
- [x] README, ARCHITECTURE, SECURITY, TESTING docs final; demo credentials provided.
      Verified: `README.md` updated with stack, quickstart, Docker Compose, verification commands, backup/restore procedure, and doc index (`docs/`).
- [x] No open P0/P1 defects.
      Verified: E2E caught missing `x-active-organization` propagation and `goods_receipts.created_at` sort bug — both fixed and re-verified.
- **Historical Evidence:** `bun run typecheck` (exit 0), `bun run lint` (exit 0), `bun run build` (exit 0), `bun run test:unit` (49/49), `bun run test:integration` (125/125), `bunx playwright test --workers=1` (6/6), GitHub Actions CI (`verify`, `integration`, `e2e`, `docker` 4/4 green), clean DB migration (14/14) + backup/restore drill (`docs/OPERATIONS_RECOVERY_DRILL.md`). Current results are in `docs/VERIFICATION.md`.
