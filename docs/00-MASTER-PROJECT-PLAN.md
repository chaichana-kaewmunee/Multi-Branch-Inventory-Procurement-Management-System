# STOCKFLOW — Master Project Plan

**Project:** Multi-Branch Inventory & Procurement Management System
**Status:** Phase 0 — Planning (read-only, no implementation)
**Baseline date:** — (set at Gate 0 approval)
**Document owner:** Project Owner
**Planning agent:** AI assistant (read-only during Phase 0)

---

## 1. Purpose

This is the single source of truth for the STOCKFLOW planning phase. It defines
what is being built, in which order, which documents exist, who decides what,
and when the project is allowed to move from planning to code.

---

## 2. Project Summary

STOCKFLOW is a multi-branch inventory and procurement management platform for
businesses operating several branches/warehouses. It centralizes product data,
stock balances, purchasing, goods receiving, stock transfers and stocktaking,
with strict traceability (append-only stock ledger), multi-tenant organization
isolation and role-based access control.

| Item             | Value                          |
| ---------------- | ------------------------------ |
| Project type     | Business management system     |
| Architecture     | Modular monolith               |
| Frontend         | React + TypeScript + Vite      |
| Backend          | Bun + Elysia + TypeScript       |
| Database         | PostgreSQL + Drizzle ORM       |
| API              | REST, versioned `/api/v1`      |
| Auth             | Session-based (HttpOnly cookie)|
| Tenancy          | Shared DB / shared schema      |
| Deployment       | Docker / Docker Compose        |
| UI language      | Thai / English                |
| Target           | Portfolio, production-oriented|

---

## 3. Phase 0 Deliverables (this document set)

| # | Document                              | File                             |
| - | ------------------------------------- | -------------------------------- |
| 1 | Master Project Plan (this file)       | `00-MASTER-PROJECT-PLAN.md`      |
| 2 | Product Requirements Document        | `01-PRD.md`                      |
| 3 | Software Requirements Specification  | `02-SRS.md`                      |
| 4 | System Architecture                  | `03-ARCHITECTURE.md`             |
| 5 | Database Design & ERD                | `04-DATABASE.md`                 |
| 6 | API Specification                    | `05-API.md`                      |
| 7 | Business Rules & Domain Model       | `06-BUSINESS-RULES.md`           |
| 8 | Owner Decision Records               | `07-OWNER-DECISIONS.md`          |
| 9 | Security Threat Model                | `08-SECURITY.md`                 |
| 10| Testing Strategy                     | `09-TESTING.md`                  |
| 11| Risk Register                        | `10-RISK-REGISTER.md`            |
| 12| Development Roadmap                 | `11-ROADMAP.md`                  |
| 13| Phase Gate Acceptance Criteria       | `12-PHASE-GATES.md`              |
| 14| Project File Structure               | `13-FILE-STRUCTURE.md`           |

All documents live in `docs/`. Business rules, ERD and API contracts in these
documents are **normative**: implementation must match them, and any change
must first be reflected here.

---

## 4. Phase Model

| Phase | Name                  | Key deliverables                          |
| ----- | --------------------- | ----------------------------------------- |
| 0     | Planning & Design     | This document set, Gate 0 approval         |
| 1     | Foundation            | Monorepo, DB, migrations, CI skeleton     |
| 2     | Identity & Security   | Auth, sessions, orgs, membership, RBAC     |
| 3     | Inventory Core        | Products, warehouses, ledger, balances     |
| 4     | Procurement           | Suppliers, PO, approval, goods receiving  |
| 5     | Warehouse Operations  | Stock transfers, stocktaking              |
| 6     | Reports & UI          | Dashboard, reports, i18n, search/filter     |
| 7     | Production Hardening  | E2E, security tests, Docker, docs         |

Rule: **a phase is not complete until its gate is passed.** A failed gate
freezes new feature work; only gate-fixing is allowed. See
`12-PHASE-GATES.md`.

---

## 5. Decision Model (ODR)

Architecture- and data-affecting decisions are recorded as Owner Decision
Records (ODR) in `07-OWNER-DECISIONS.md`. Each ODR has: the question, the
recommended default, the owner's final decision, and the date.

- The AI agent must **not** pick an ODR unilaterally; it proposes defaults.
- An ODR marked `PROPOSED` is not decided; work depending on it is blocked.
- Gate 0 requires every ODR to be in state `ACCEPTED` or `REJECTED`.
- Implementation must not contradict an `ACCEPTED` ODR. If it must change,
  the ODR is reopened and the owner re-decides **before** the code changes.

The 15 baseline ODRs (ODR-01 … ODR-15) come from the initial proposal and are
pre-filled with recommended defaults in `07-OWNER-DECISIONS.md`.

---

## 6. Working Rules for the AI Agent

1. **Phase 0 is read-only**: no source code, no migrations, no dependency
   installs until Gate 0 is approved by the owner.
2. Never invent business rules; propose them in `06-BUSINESS-RULES.md` for
   owner review.
3. Every assumption that affects schema, security or money must become an ODR.
4. Planning documents may create/update files under `docs/` only.
5. Report honestly what was checked; never claim tests/builds pass without
   running them.
6. Follow the phase model: never start Phase N+1 work while Gate N is open.

---

## 7. Phase 0 Status Tracking

| Step                                | Status   |
| ----------------------------------- | -------- |
| Workspace inspected                 | Done     |
| Document skeleton created           | In progress |
| ODR defaults drafted                 | In progress |
| Owner reviews ODRs                  | **Pending — owner action** |
| Owner reviews business rules        | **Pending — owner action** |
| Gate 0 checklist signed off         | **Pending — owner action** |

Gate 0 itself (see `12-PHASE-GATES.md`) is passed only when the owner has
reviewed the ODRs and business rules and explicitly approved the baseline.

---

## 8. Next Actions

1. Owner reviews `07-OWNER-DECISIONS.md` and answers each ODR.
2. Owner reviews `06-BUSINESS-RULES.md` (especially approval policies,
   over-receiving policy, in-transit handling, costing method).
3. Owner approves Gate 0.
4. Phase 1 (Foundation) may then start.
