# STOCKFLOW — Phase Gate Acceptance Criteria

**Status:** Draft v0.1 — Phase 0
A gate is binary: every criterion is verifiable, and evidence is recorded
(command output, test run, screenshot). If a gate fails, work stops on new
features until it passes (proposal §11).

---

## Gate 0 — Planning Complete
- [ ] All 15 proposal ODRs **and** the 7 added ODRs (07-OWNER-DECISIONS.md) are ACCEPTED or REJECTED.
- [ ] Business scope fixed; out-of-scope list agreed (PRD §Scope).
- [ ] Every critical workflow has a state machine (06-BUSINESS-RULES.md §6).
- [ ] Database ownership per table decided (04-DATABASE.md §Table ownership).
- [ ] Security boundaries defined (08-SECURITY.md §STRIDE).
- [ ] Test contract lists exist (09-TESTING.md) for unit/integration/concurrency/E2E.
- [ ] Risk register reviewed (10-RISK-REGISTER.md).
- **Evidence:** owner sign-off in chat/commit message; docs committed.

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
- [ ] RBAC enforced server-side on a real mutation route: `requirePermission`, auditor read-only (SEC-10), mid-session role removal takes effect on next request (SEC-11).
      Partial: SEC-10 and SEC-11 pass over HTTP (`tests/integration/rbac-http.test.ts`, 5/5) on the test-only probe `POST /api/v1/_probe/adjust`, which is NOT mounted in `server.ts`. No production mutation route uses `authorize()` yet. Decision: keep the probe test-only and close SEC-10/11 on the first real Phase 3 mutation route (not a placeholder route added to `server.ts`).
- [x] Active organization comes from the server-side membership, not a client header; forged `X-Active-Organization` → 403 (SEC-05).
      Verified: `tests/integration/rbac-http.test.ts` — forged org returns 403 with message "No active membership in this organization", while the same session with its own org returns 200 (positive control). Helper level: `rbac.test.ts` (6/6).
- [x] Oversized payload rejected with 413/422 (SEC-21).
      Verified: `tests/integration/rbac-http.test.ts` — a 1 MB `branchId` returns 422 from the schema (`maxLength: 36`) before the handler runs.
- **Evidence:** `auth-routes`/`rbac` integration test output; curl runs for SEC-05/10/11/21.

**Moved out of Gate 2 (need tables from later phases; tested there):**
- SEC-01…04 (tenant isolation on products/suppliers) → Gate 3 and Gate 4.
- SEC-06…07 (branch scope on balances and transfers) → Gate 3 and Gate 5.
- SEC-08…09 (approval permission and self-approval on PO) → Gate 4.
- SEC-12…15 (idempotent posting, cancel rules, ledger privileges) → Gate 3, Gate 4, Gate 5.
- SEC-22…23 (SQL-injection strings and invalid quantities) → Gate 3 (first quantity endpoint).
- Gate 7 keeps the full SEC-01…23 suite as the release check.

## Gate 3 — Inventory Core
- [ ] Product/warehouse/branch/category/unit CRUD with per-org SKU uniqueness.
- [ ] Receive/adjust posting writes movement + balance atomically (BR-002/021).
- [ ] Adjustment workflow states enforced; posting idempotent.
- [ ] Reconciliation SQL: `SUM(movements) == balance` for all rows — zero mismatches.
- [x] C-01, C-02, C-07 concurrency tests pass (never negative; no double effect). Evidence: `tests/integration/concurrency-stock.test.ts` (4/4), plus ODR-06 ledger immutability test.
- [ ] Ledger is append-only at DB privilege level (SEC-15).
- [ ] Product with stock cannot be deactivated.
- [ ] Audit helper writes an `audit_logs` row in the same transaction as the mutation (BR-026, R1). Moved here from Gate 2: it needs the inventory tables.
- **Evidence:** test run output including concurrency suite + reconciliation result.

## Gate 4 — Procurement & Receiving
- [ ] Supplier CRUD; PO create/submit/approve/cancel per state machine.
- [ ] Self-approval blocked (BR-024); approver requires `purchase.approve`.
- [ ] Partial receiving works; PO status transitions correctly (BR-050).
- [ ] Over-receive rejected (BR-042); damaged qty policy per ODR-16.
- [ ] Idempotent posting (SEC-12/13); C-03/C-05 pass.
- [ ] Audit trail covers the whole workflow.
- **Evidence:** workflow test run; one manual end-to-end walkthrough recorded.

## Gate 5 — Warehouse Operations
- [ ] Transfer workflow states enforced with row locks (C-04).
- [ ] After dispatch: source reduced, in-transit recorded, destination untouched;
      after receive: destination increased, in-transit cleared — reconciliation clean.
- [ ] Same-warehouse/self-state-violation rejections tested.
- [ ] Stock count → variance → adjustment document → posting works end to end.
- [ ] Cancellation rules enforced everywhere.
- **Evidence:** test output + reconciliation; transfer ledger walkthrough.

## Gate 6 — Reports & Frontend Complete
- [ ] Dashboard cards match real queries (spot-checked against SQL).
- [ ] All report endpoints in 05-API.md implemented with filters + pagination.
- [ ] CSV export correct for large-ish datasets.
- [ ] i18n TH/EN complete on shipped screens; no missing keys.
- [ ] Loading/empty/error states on all async views; forms validate.
- [ ] No critical UI flow missing (compare with PRD screen list).
- **Evidence:** screenshots; report-vs-SQL cross-check notes.

## Gate 7 — Production Hardening
- [ ] Playwright critical journeys (09-TESTING.md §6) green.
- [ ] Security regression suite green; manual red-team pass done.
- [ ] Docker production build runs; deploy-from-scratch on clean VPS/container rehearsed.
- [ ] Migrations apply from empty DB; backup/restore procedure tested.
- [ ] Performance spot-checks on indexed hot queries (EXPLAIN, no seq scans on hot paths).
- [ ] README, ARCHITECTURE, SECURITY, TESTING docs final; demo credentials provided.
- [ ] No open P0/P1 defects.
- **Evidence:** full CI run, deploy log, backup/restore log.
