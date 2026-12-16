# STOCKFLOW — Risk Register

**Status:** v1.0.0 — Implemented (Baseline Spec)
Impact/severity: Critical · High · Medium · Low

| ID   | Risk                                   | Impact   | Likelihood | Mitigation                                                            | Owner area |
| ---- | -------------------------------------- | -------- | ---------- | --------------------------------------------------------------------- | ---------- |
| R-01 | Cross-tenant data leakage (IDOR)       | Critical | Medium     | Tenant context from session only; composite FKs; SEC-01…05 suite; 404 masking | Security   |
| R-02 | Negative stock under concurrency       | Critical | High       | Row locks + atomic updates; CHECK constraint backstop; C-01 test       | Inventory  |
| R-03 | Duplicate transactions (double submit) | High     | High       | Idempotency keys; state transition guard; C-03 test                    | All docs   |
| R-04 | Ledger/balance mismatch                | Critical | Medium     | Single-transaction writes; reconciliation SQL in every test; constraint checks | Inventory  |
| R-05 | Wrong approval (self/unauthorized)     | High     | Medium     | BR-024 + RBAC checks; SEC-08/09 tests                                 | Workflow   |
| R-06 | Concurrent transfer state corruption  | High     | Medium     | State machine checks with row lock (`FOR UPDATE`); C-04 test          | Transfer   |
| R-07 | Reports disagree with transactions    | High     | Medium     | Reports read the same ledger/balance tables; reconciliation tests     | Reports    |
| R-08 | Migration failure / drift              | High     | Medium     | Migration CI on clean DB; down-migrations required; versioned         | Database   |
| R-09 | Cross-branch access by scoped users    | Critical | Medium     | Branch scope filter; SEC-06/07 tests                                  | Security   |
| R-10 | Performance degradation at scale     | Medium   | High       | Indexes per query plan; pagination mandatory; N+1 lint; EXPLAIN on hot queries | Performance|
| R-11 | Windows/Bun toolchain friction         | Medium   | High       | Phase 1 smoke test of whole toolchain; docker-compose fallback for PG; document exact versions | Foundation |
| R-12 | Scope creep (requisition, reservations, variants) | High  | High       | ODR-17/18/22 defer them; change requires owner sign-off                | Scope      |
| R-13 | Solo-dev sequencing risk (frontend too early) | Medium | High | Roadmap order: domain → DB → backend → frontend                     | Planning   |
| R-14 | Soft-delete consistency errors         | Medium   | Medium     | ODR-20: status-based, product with stock cannot deactivate            | Master data|
| R-15 | Timezone/locale bugs in reports        | Medium   | Medium     | TIMESTAMPTZ everywhere; display-only conversion; test fixtures across TZ | Reports    |
| R-16 | Session/permission cache staleness     | Medium   | Medium     | ≤ 60 s TTL documented; revocation endpoint; SEC-11 test               | Security   |
| R-17 | Document number gaps under rollback   | Low      | Medium     | Counter inside same transaction as insert (no separate commit) — gaps only on failed txn, accepted | Inventory |
| R-18 | Fixture/test flakiness in concurrency suites | Medium | Medium | Deterministic harness; retry policy documented; CI serializes concurrency suites | Testing |

## Monitoring triggers (act when seen)

- Reconciliation SQL finds any row → **stop-the-line**: fix before new features.
- Any SEC test fails in CI → PR cannot merge regardless of other status.
- A concurrency test passes only after retry tuning → review transaction code.

## Explicit non-risks (V1)

- Horizontal scaling, multi-region (single instance design).
- Massive data volumes (portfolio scale; indexes designed up to ~10⁶ movements).
