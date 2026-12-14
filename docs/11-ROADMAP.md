# STOCKFLOW — Development Roadmap

**Status:** v1.0.0 — Implemented (Baseline Spec)
Solo developer · estimate **12–16 weeks** (planning estimate, not a promise)

---

## Phase overview

| Phase | Focus                     | Weeks  | Gate |
| ----- | ------------------------- | ------ | ---- |
| 0     | Planning & Design         | 1–2    | Gate 0 |
| 1     | Foundation                | 1–2    | Gate 1 |
| 2     | Identity & Security       | 1–2    | Gate 2 |
| 3     | Inventory Core            | 2–3    | Gate 3 |
| 4     | Procurement & Receiving   | 1–2    | Gate 4 |
| 5     | Warehouse Operations      | 1–2    | Gate 5 |
| 6     | Reports & Frontend        | 1–2    | Gate 6 |
| 7     | Production Hardening      | 2      | Gate 7 |

Hard rule: **a phase is not done until its gate passes. No parallel feature
work while a gate is red.**

---

## Phase 0 — Planning & Design (current)
Deliverables: the documents in `docs/` (this set).
Exit: Gate 0 (see 11-PHASE-GATES.md) — owner accepted all ODRs.

## Phase 1 — Foundation
Scope: Bun workspace monorepo, Elysia server skeleton, React/Vite app,
Drizzle + PostgreSQL + docker-compose, migration pipeline, env validation,
CI (typecheck/lint/test/build), health endpoint, first migration set
(organizations, users, sessions).
Exit: Gate 1.

## Phase 2 — Identity & Security
Scope: register/login/logout, sessions, Argon2id, rate limiting, CSRF,
membership + roles/permissions + branch scope, audit log foundation,
security test suite SEC-01…SEC-23.
Exit: Gate 2.

## Phase 3 — Inventory Core
Scope: products, categories, units, warehouses/branches, stock balance +
ledger, adjustment workflow (submit/approve/post), reconciliation query,
concurrency tests C-01/C-02/C-07.
Exit: Gate 3.

## Phase 4 — Procurement & Receiving
Scope: suppliers, purchase orders + approval, GRN partial receiving,
over-receive policy, idempotency, C-03/C-05, audit coverage.
Exit: Gate 4.

## Phase 5 — Warehouse Operations
Scope: stock transfers with in-transit handling, transfer events, stock
counts + reconciliation → adjustment, C-04, cancellation rules.
Exit: Gate 5.

## Phase 6 — Reports & Frontend completion
Scope: dashboard, reports (valuation, movements, purchase summary, aging,
low-stock), CSV export, filters/pagination polish, i18n TH/EN, empty/
loading/error states.
Exit: Gate 6.

## Phase 7 — Production Hardening
Scope: Playwright E2E suite, security regression run, performance checks,
Docker production build, backup/restore docs, README + demo credentials,
portfolio documentation.
Exit: Gate 7.

---

## Sequencing principles

1. Domain + database correctness before UI (proposal §14).
2. Every stock-touching feature ships with its reconciliation + concurrency
   tests in the same phase — never "later".
3. Frontend per phase consumes only finished APIs; no mock-ahead contracts.
4. Weekly: run reconciliation SQL + security suite; treat failures as
   stop-the-line.
