# STOCKFLOW — Multi-Branch Inventory & Procurement Management System

Advanced full-stack portfolio project: multi-tenant (multi-organization,
multi-branch) inventory and procurement platform with a strict append-only
stock ledger, row-locked concurrency control, RBAC, and full workflow
support (purchase orders, goods receiving, stock transfers, stocktaking).

**Status: Phase 0 — Planning (read-only). No application code yet.**

## Stack

| Layer      | Technology                                |
| ---------- | ----------------------------------------- |
| Frontend   | React + TypeScript + Vite, TanStack Query, Zustand, Tailwind |
| Backend    | Bun + Elysia + TypeScript                 |
| Database   | PostgreSQL + Drizzle ORM                   |
| Testing    | Vitest · integration (real PG) · Playwright |
| Deployment | Docker Compose                             |

## Planning documents (`docs/`)

| # | Document | Content |
|---|----------|---------|
| 00 | [Master Project Plan](docs/00-MASTER-PROJECT-PLAN.md) | scope, vision, plan |
| 01 | [PRD](docs/01-PRD.md) | product requirements, users, features |
| 02 | [SRS](docs/02-SRS.md) | functional & non-functional requirements |
| 03 | [Architecture](docs/03-ARCHITECTURE.md) | modular monolith, layers, flows |
| 04 | [Database](docs/04-DATABASE.md) | ERD, tables, constraints, decisions |
| 05 | [API Specification](docs/05-API.md) | REST endpoints, contracts |
| 06 | [Business Rules](docs/06-BUSINESS-RULES.md) | domain model, state machines, rules |
| 07 | [Owner Decisions](docs/07-OWNER-DECISIONS.md) | 22 ODRs awaiting owner sign-off |
| 08 | [Security](docs/08-SECURITY.md) | threat model, security test cases |
| 09 | [Testing Strategy](docs/09-TESTING.md) | pyramid, concurrency tests, gates |
| 10 | [Risk Register](docs/10-RISK-REGISTER.md) | 18 tracked risks |
| 11 | [Roadmap](docs/11-ROADMAP.md) | phases 0–7, sequencing principles |
| 12 | [Phase Gates](docs/12-PHASE-GATES.md) | binary acceptance criteria |
| 13 | [File Structure](docs/13-FILE-STRUCTURE.md) | monorepo layout, conventions |

## Core engineering ideas

1. **Append-only ledger** — every quantity change writes one immutable
   `stock_movements` row; corrections happen through new documents only.
2. **Ledger and balance updated atomically** — one PostgreSQL transaction,
   `SELECT … FOR UPDATE` on the balance row; negative stock impossible.
3. **Multi-tenant by shared schema** — `organization_id` everywhere plus
   composite foreign keys; tenant context resolved from the session, never
   from client input.
4. **Workflow documents are state machines** — PO/GRN/transfer/adjustment/
   count with server-enforced transitions, single-step approvals,
   self-approval blocked.
5. **Idempotency everywhere money/stock moves** — idempotency keys on
   posting endpoints; replaying a request has no extra effect.
6. **Test contract over test count** — reconciliation SQL (ledger sum must
   equal balance) runs as part of the integration suite; concurrency tests
   C-01…C-07 are release gates.

## Development phases

0. Planning & design ← **current**
1. Foundation (monorepo, DB, CI)
2. Identity & security (auth, RBAC, tenant)
3. Inventory core (products, warehouses, ledger, concurrency)
4. Procurement & receiving
5. Warehouse operations (transfers, stocktaking)
6. Reports & frontend completion
7. Production hardening & portfolio package

A phase gate (see `docs/12-PHASE-GATES.md`) must pass before the next phase
starts.
