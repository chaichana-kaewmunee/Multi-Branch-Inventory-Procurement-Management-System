# STOCKFLOW — Testing Strategy

**Status:** v1.0.0 — Implemented (Baseline Spec)
Tools: **Vitest** (unit) · **Bun test or Vitest** (integration) · **Playwright** (E2E)

---

## 1. Philosophy

The value of this system is *correctness of stock data under real database
semantics*. Therefore:

1. Integration tests run against **real PostgreSQL** (Docker), never mocked DB.
2. Concurrency tests are first-class, not an afterthought.
3. Tests assert **business invariants** (ledger consistency, no negative
   stock, idempotency), not just happy paths.
4. A passing count of tests proves nothing; the required scenarios below are
   the definition of done for each gate.

---

## 2. Test Pyramid

```
        ┌───────────────┐
        │  E2E (Playwright)      │  critical user journeys
      ┌─┴─────────────────┴─┐
      │ Integration (API+PG) │  workflows, security, concurrency
    ┌─┴───────────────────────┴─┐
    │ Unit (domain + use cases) │  state machines, rules, math
    └───────────────────────────┘
```

---

## 3. Unit Tests (domain, no DB)

| Area             | Cases                                                        |
| ---------------- | ------------------------------------------------------------ |
| State machines   | Every legal transition allowed; every illegal one rejected
                    (PO/GRN/adjustment/transfer/count matrices)          |
| Quantity rules   | BR-040…BR-045: zero/negative rejected, over-receive rejected,
                    damage counting, availability check                    |
| Approval policy  | Self-approval blocked; missing permission rejected            |
| Doc numbers      | Format, per-org sequence isolation (counter logic, mocked store)|
| Low stock        | ≤ reorder_point triggers flag; 0 reorder_point never flags     |
| Variance math    | counted − expected; aging bucket boundaries (30/60/90)        |
| Idempotency cache | Explicit date-field revival; malformed cached dates rejected |
| Error mapping    | Domain error → HTTP code mapping table                       |

## 4. Integration Tests (API + PostgreSQL)

### 4.0 Isolated PostgreSQL setup (Windows PowerShell)

The integration suite uses a dedicated test database. Do not point it at the
development or production Compose database. PostgreSQL has no published host
port; the test runner joins its internal Docker network and reaches the database
as `test-db:5432`. In a fresh PowerShell session, prepare a unique instance
and random password without printing the password:

```powershell
$env:STOCKFLOW_TEST_INSTANCE = 'test-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$rng.Dispose()
$env:STOCKFLOW_TEST_DB_PASSWORD = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
$env:STOCKFLOW_TEST_DATABASE_CONFIRM = 'I_ACCEPT_DISPOSABLE_STOCKFLOW_TEST_DB'
```

Use the wrapper for all test Compose operations:

```powershell
.\scripts\test-database-compose.ps1 -Action Config
.\scripts\test-database-compose.ps1 -Action Start
.\scripts\test-database-compose.ps1 -Action Migrate
.\scripts\test-database-compose.ps1 -Action Test
.\scripts\test-database-compose.ps1 -Action Stop
```

The wrapper always supplies `--env-file docker-compose.test.env` and the
expected `--project-name`. PowerShell process variables take precedence over
the explicit Compose env file; that file is intentionally empty. Supplying
`--env-file` prevents Compose from loading the repository-root `.env`.
Compose project-name precedence is CLI `--project-name`, then
`COMPOSE_PROJECT_NAME`, then the Compose `name`, then the project directory.
The Compose file's required `name` includes the instance ID as a safe default;
the wrapper passes the same exact name as the highest-precedence CLI value.
Do not invoke test Compose commands with a different project-name override.

`Migrate` and `Test` build and run a disposable Bun runner container on the
internal network. Compose injects the test URL and expected identity into that
container only; the database URL is not needed in the host PowerShell
environment. The runner has no published ports or external network. Image
builds may fetch the Bun base image and locked packages; that build-time
network access is separate from the runner's internal-only runtime network.
Integration setup creates a `NOLOGIN` `api_user` role with `USAGE` on `public`
and `SELECT`/`INSERT` on `audit_logs` for the FR-1202 permission test. It does
not create an API password or use this role for application connections.

For instance `test-ab12cd34ef56`, the exact cleanup targets are project
`stockflow-test-test-ab12cd34ef56` and volume
`stockflow-test-data-test-ab12cd34ef56`. The Stop action displays both names
and requires typing both before it runs `down --volumes`; it never uses
`--remove-orphans`. Start refuses a previously registered instance ID, an
existing project container, volume, or network. `Migrate` and `Test` require
the registered database container to be healthy. The non-secret instance
registry is stored under `%LOCALAPPDATA%\StockFlow`. Before either operation,
the wrapper also confirms the DB has no published ports and is attached only
to its instance's internal network.

The PowerShell process environment overrides values in the explicit Compose
env file; the wrapper rejects any non-comment content in that file and checks
all host-provided Compose-required values before invoking Compose. The
migration and Vitest guards use only the explicit runner-only
`STOCKFLOW_TEST_DATABASE_URL`, never generic `DATABASE_URL` as a fallback. The
instance ID must be fresh for each setup.

`Migrate` invokes the dedicated `bun run db:migrate:test` entry point inside
the runner with the confirmation, instance, explicit test URL, and matching
expected identity. It validates the connected database, role, server port, and
application name before migration metadata or schema changes, and never loads
root `.env`. The normal `bun run db:migrate` path remains unchanged for
development and deployment.

### 4.1 Inventory core
- Receive 10 → balance +10, one movement `receipt`.
- Receipt WAC uses PO line cost; damaged receipt quantity counts against the
  PO but is excluded from on-hand stock and valuation.
- Per-warehouse weighted average updates atomically; adjustment fallback,
  issue-cost preservation, and transfer-cost carry-forward are verified.
- Adjustment −5 → balance −5, movement `adjustment_decrease`.
- Issue/adjust below zero → 409 INSUFFICIENT_STOCK, balance unchanged, **no
  movement row written**.
- Duplicate SKU per org rejected; same SKU in another org allowed.
- Reconciliation: after every scenario, `SUM(movements) == balance.quantity`
  (SQL assertion, not JS re-computation).
- Warehouse with stock cannot be deactivated.

### 4.2 Procurement & receiving
- Full workflow: create PO → submit → approve → GRN (partial) → post → PO
  `partially_received` → GRN (rest) → post → PO `fully_received`.
- Over-receive on a line → 409 OVER_RECEIVE_REJECTED.
- Receiving against non-approved PO → 409.
- Post GRN twice (same key) → one movement set; (different key) → 409.
- Cancel PO after any receipt → 409.
- Approval by creator → 409; approval by non-privileged user → 403.

### 4.3 Transfers
- Full workflow with two warehouses; after dispatch: source −qty,
  `in_transit_quantity = qty`, destination unchanged; after receive:
  destination +qty, in-transit cleared; ledger sums reconcile both rows.
- Dispatch more than available → 409, no partial effects.
- Same warehouse → 422.
- Receive before dispatch → 409; double dispatch → 409.
- Cancel after dispatch → 409.

### 4.4 Stocktaking
- Create count → snapshot expected; submit counts → variance computed;
  reconcile → adjustment doc created in `draft` → approve → post → balance
  matches counted, movements consistent.

### 4.5 Security (all SEC-01…SEC-23 from 08-SECURITY.md)
- Automated suite; runs in CI against seeded two-org fixtures.

### 4.6 Audit
- Every mutation scenario also asserts an audit row (actor, action, entity).

## 5. Concurrency Tests (the critical set)

Harness: N parallel API calls (or direct use-case calls on N connections)
against real PG.

| ID  | Scenario                                            | Expectation                        |
| --- | --------------------------------------------------- | ---------------------------------- |
| C-01| Stock 10; concurrently issue 8 and 7                | Exactly one succeeds; final = 2 or 3; never negative |
| C-02| Stock 10; 20 concurrent receipts of 1               | Final = 30 exactly; 20 movements   |
| C-03| GRN post retried concurrently (same idempotency key)| Exactly one ledger effect           |
| C-04| Transfer dispatch + cancel race                    | One wins; no lost stock            |
| C-05| Two GRNs for same PO line at the edge of over-receive| Combined ≤ ordered; one rejected  |
| C-06| Document number generation under concurrent creation| Unique, gapless per org            |
| C-07| Balance row upsert race (first receipt of a product)| Exactly one row; both effects applied |
| C-08| Concurrent multi-item postings with reverse input order| Both complete without deadlock     |

Implementation notes: use multiple pooled clients, run inside one test with
Promise.all; assert with reconciliation SQL afterwards. Retryable serialization
failures retried explicitly (documented policy). Multi-item stock posting locks
all products by ascending ID before locking warehouses by ascending ID; callers
must post the full batch rather than loop single-item postings.

## 6. E2E Tests (Playwright)

Critical user journeys (headless against docker-compose stack):

1. Register → create org → login.
2. Create branch, warehouse, category, unit, product.
3. Create supplier + PO → approve.
4. Receive full PO → verify balance on dashboard.
5. Create transfer → approve → dispatch → receive → verify both warehouses.
6. Create stock count → reconcile → verify balance.
7. Permission journey: login as staff, verify hidden actions + 403 page.
8. Language switch TH/EN.

## 7. Test Data & Fixtures

- `tests/fixtures` factory helpers: org, user, membership+role, warehouse,
  product, PO/GRN builders.
- Seeded two-organization dataset for isolation tests.
- Each integration test uses a fresh schema or transactional rollback; suites
  run in parallel with per-database isolation.

## 8. CI Quality Gates (every PR)

| Gate                | Command (example)                        |
| ------------------- | ---------------------------------------- |
| Typecheck           | `bunx tsc -b --noEmit` (or `tsc -b`)     |
| Lint                | `bun run lint`                           |
| Unit tests          | `bun run test:unit`                      |
| Integration tests   | `bun run test:integration` inside the isolated runner (locally use `.\scripts\test-database-compose.ps1 -Action Test`) |
| Build               | `bun run build`                          |
| Migration check     | apply all migrations to clean DB → pass  |
| Reconciliation check| reconciliation SQL returns 0 rows after suite |

E2E + security suite run nightly and before each gate review.
Running the Vitest command directly on the host without the isolated runner
environment intentionally fails with `STOCKFLOW_TEST_DATABASE=1 is required`;
the guard prevents accidental use of development or production databases.

## 9. Definition of "Tested"

A feature is tested when: (a) unit matrix for its rules passes, (b) its
integration scenarios pass on real PG, (c) any stock effect is covered by the
reconciliation assertion, (d) failure modes (insufficient stock, wrong state,
duplicate submit) have explicit tests. Branch coverage targets are advisory;
the scenario lists in this document are the contract.
