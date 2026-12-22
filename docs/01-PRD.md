# STOCKFLOW — Product Requirements Document (PRD)

**Status:** v1.0.0 — Implemented (Baseline Spec)
**Reviewers:** Project Owner

---

## 1. Product Vision

A centralized platform where a business with multiple branches and warehouses
manages products, stock, purchasing, goods receiving, stock transfers and
stocktaking in one system — with accurate, auditable stock data and
permission-controlled operations.

**Non-goals (V1):** accounting/GL, payroll, e-commerce integration, AI demand
forecasting, native mobile apps, payment gateways, multi-currency accounting.

---

## 2. Target Users & Personas

| Persona               | Responsibility                        | Primary needs                        |
| --------------------- | ------------------------------------- | ------------------------------------ |
| Organization Owner    | Owns the organization                 | Overview, approvals, member management|
| Organization Admin    | Manages members, branches, catalogs   | Administration tools                 |
| Warehouse Manager    | Controls warehouse operations        | Balances, approvals, transfers       |
| Procurement Staff     | Buys goods                           | Requisitions, POs, supplier data     |
| Warehouse Staff      | Receives and issues goods             | Receiving, transfers, counts         |
| Auditor               | Reviews history and reports           | Read-only trails, reports            |

---

## 3. User Stories (prioritized)

### P0 — Security foundation & core data
- US-001 As an owner, I can register, log in and out securely, so only I can
  access my organization.
- US-002 As an owner, I can create an organization and invite members with
  roles, so access is controlled.
- US-003 As an admin, I can manage branches and warehouses per branch.
- US-004 As an admin, I can manage products (SKU, category, unit, status).
- US-005 As any staff, I can view current stock balances per warehouse.
- US-006 As an auditor, I can view the full stock movement history of any
  product, so changes are traceable.

### P1 — Purchase & warehouse operations
- US-007 As procurement staff, I can create and submit purchase orders to a
  supplier.
- US-008 As a manager, I can approve or reject purchase orders (not my own).
- US-009 As warehouse staff, I can receive goods against a PO, including
  partial receipts, and stock increases only after posting.
- US-010 As warehouse staff, I can request, approve, dispatch and receive
  stock transfers between warehouses.
- US-011 As a manager, I can create stock adjustments and have them approved
  before they affect stock.
- US-012 As a warehouse manager, I can run a stock count and reconcile
  variances via approved adjustments.
- US-013 As any user, I am notified of documents awaiting my action.

### P2 — Insights & polish
- US-014 As an owner, I can see a dashboard of key figures (stock value,
  low-stock items, pending POs/transfers, recent movements).
- US-015 As an auditor, I can run reports (valuation, movements, purchases,
  aging, low stock) and export CSV.
- US-016 As a user, I can use the app in Thai or English.

---

## 4. Functional Scope by Module

| #  | Module          | P0/P1/P2 | Scope (V1)                                              | Explicitly out (V1)        |
| -- | --------------- | -------- | ------------------------------------------------------- | -------------------------- |
| 01 | Product         | P0       | CRUD, SKU/barcode, categories, units, status            | Variants, images          |
| 02 | Inventory       | P0       | Ledger, balances, adjustments w/ approval, low stock   | Reservations/holding      |
| 03 | Warehouse       | P0       | Warehouses per branch, locations (bin/shelf) basic      | Bin-level balances        |
| 04 | Procurement     | P1       | PO + approval workflow, suppliers, PO history          | Requisitions module       |
| 05 | Goods Receiving | P1       | GRN, partial receive, over-receive reject, damaged qty  | Multi-warehouse split GRN |
| 06 | Stock Transfer  | P1       | Request → approve → dispatch → receive, in-transit      | Multi-leg routing         |
| 07 | Stocktaking     | P1       | Count documents, variance, approved reconciliation     | Cycle counting schedules  |
| 08 | Users & Access  | P0       | Users, roles, permissions, org isolation, branch access | SSO, external identity   |
| 09 | Reports         | P2       | Dashboard, valuation, movements, purchases, aging, CSV | BI tool integration       |
| 10 | Audit           | P1       | Audit trail, document events, notifications (simple)    | Email/SMS delivery        |

Variants, requisitions, reservations and bin-level balances are **deferred from V1**
to keep the inventory core small and verifiable.

### V1.1 Zero-Budget Enhancements (Planned — No External Paid Services)

To expand warehouse and procurement capabilities with **zero infrastructure/API cost** (using only the existing PostgreSQL, Bun/Elysia, and React stack), the following modules are promoted from backlog into V1.1 scope:

| Priority | Feature | Zero-Budget Design |
| -------- | ------- | ------------------ |
| **P1** | **Purchase Requisitions (PR)** | Internal request workflow (`draft → submitted → approved → converted_to_po` / `rejected`) that converts approved PRs directly into Draft POs. |
| **P1** | **Quarantine & Supplier Claims** | Track `damagedQuantity` from GRNs into a quarantine/claim register (`open → claimed / returned / written_off`) without polluting sellable stock. |
| **P1** | **Stock Reservations** | Add `reserved_quantity` to `stock_balances` (`available = quantity - reserved_quantity`) to lock stock for approved transfers/orders before dispatch. |
| **P2** | **Product Variants & Image URL** | Parent/variant attributes (e.g. size/color) and external `imageUrl` (no paid object-storage required). |
| **P2** | **Bin/Shelf Tags & Cycle Count Schedules** | Lightweight bin/shelf location labels on products/warehouses and DB-driven cycle-count due reminders (no external cron/worker service). |

**Remains Out of Scope (Zero-Budget Policy):** Full accounting/GL, payroll, payment gateways, multi-currency accounting, live e-commerce sync, paid AI forecasting APIs, and native iOS/Android apps (use responsive web instead).

---

## 5. Non-Functional Requirements

| Area        | Requirement                                                        |
| ----------- | ------------------------------------------------------------------ |
| Correctness | No negative stock under any concurrent load; ledger/balance always consistent |
| Security    | Tenant isolation enforced server-side on every request; RBAC on every mutating action |
| Auditability| Every stock change references a source document; append-only ledger |
| Performance | Product/balance lists ≤ 500 ms p95 for ≤ 100k movements; dashboard ≤ 1 s |
| Reliability | Idempotent posting endpoints; safe retry after failure              |
| Portability | Runs via `docker compose up` on a clean machine                    |
| i18n        | Thai and English UI; timestamps stored UTC (TIMESTAMPTZ)           |
| Maintainability | TypeScript strict mode; modular monolith; typed API contracts    |

---

## 6. Release Criteria (V1)

1. All P0/P1 user stories demonstrable end-to-end.
2. All phase gates 0–7 passed (see `12-PHASE-GATES.md`).
3. Security test list (see `08-SECURITY.md`) fully passing.
4. Concurrency tests prove no negative stock and no double-posting.
5. Docs complete (README, deployment, demo credentials, screenshots).

---

## 7. Open Product Questions (for owner)

Moving weighted-average costing is accepted for V1; damaged goods count
against PO receipt quantity but are excluded from sellable stock. See
ODR-07 and ODR-16.

1. Over-receiving policy: reject above PO quantity (default) or allow with a
   tolerance percentage?
2. Approval chains: single-step approval only (default), or configurable
   multi-step?
3. Should stocktaking support counting by product list filter (default: yes,
   by warehouse + category)?
