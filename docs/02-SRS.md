# STOCKFLOW — Software Requirements Specification (SRS)

**Status:** v1.0.0 — Implemented (Baseline Spec)

This document translates the PRD into verifiable software requirements.
Requirement IDs are referenced from the testing strategy and phase gates.

---

## 1. Functional Requirements

### 1.1 Authentication & Sessions (P0)

| ID    | Requirement                                                                 |
| ----- | --------------------------------------------------------------------------- |
| FR-101| Users register with email + password; password stored as Argon2id hash.     |
| FR-102| Login creates a session; cookie is HttpOnly, Secure, SameSite=Lax.         |
| FR-103| Logout revokes the session server-side.                                     |
| FR-104| Sessions can be listed and revoked individually by the owning user.         |
| FR-105| Login is rate-limited per IP + per account (see 08-SECURITY.md).            |
| FR-106| Every authenticated request resolves tenant context (organization, roles,
           branch scope) from the session server-side — never from client input. |

### 1.2 Organizations, Memberships, RBAC (P0)

| ID    | Requirement                                                                 |
| ----- | --------------------------------------------------------------------------- |
| FR-201| A user may belong to multiple organizations; each membership has roles.    |
| FR-202| Roles grant permissions; permissions are checked server-side per action.    |
| FR-203| Membership can be scoped to branches; unscoped = all branches.              |
| FR-204| Role assignment requires `member.manage` permission; owners cannot remove
           the last owner of an organization.                                 |
| FR-205| All tenant-scoped data queries are filtered by organization_id derived
           from membership; cross-tenant reads/writes are rejected.             |

### 1.3 Products & Catalog (P0)

| ID    | Requirement                                                                 |
| ----- | --------------------------------------------------------------------------- |
| FR-301| Products have SKU unique per organization, name, category, unit, status.   |
| FR-302| Product create/update/delete are permission-checked; delete = soft-deactivate.|
| FR-303| Product list supports search (SKU/name), category filter, status filter,
           pagination.                                                              |
| FR-304| Product detail shows balances per warehouse and recent movements.          |

### 1.4 Warehouses (P0)

| ID    | Requirement                                                                 |
| ----- | --------------------------------------------------------------------------- |
| FR-401| Warehouses belong to an organization and (optionally) a branch.             |
| FR-402| A warehouse cannot be deactivated while it holds non-zero stock.            |
| FR-403| Locations (bin/shelf codes) can be defined per warehouse (reference data
           only in V1 — balances stay at warehouse level).                     |

### 1.5 Inventory Ledger & Balances (P0)

| ID    | Requirement                                                                 |
| ----- | --------------------------------------------------------------------------- |
| FR-501| Every quantity change writes exactly one append-only `stock_movements` row
           in the same DB transaction as the balance update.                     |
| FR-502| `stock_balances` (warehouse, product) is the only readable "current stock";
           it is updated with row-level locking (`SELECT … FOR UPDATE`).        |
| FR-503| Outgoing quantity must satisfy `available ≥ qty` or the transaction is
           rejected; negative stock is impossible (CHECK constraint as backstop).|
| FR-504| Ledger rows are immutable; corrections happen via reversal/adjustment only.|
| FR-505| Balance recomputed from the ledger must equal the stored balance
           (reconciliation test required).                                      |
| FR-506| Low-stock: product has optional reorder point; balance below it appears in
           low-stock queries and dashboard.                                    |

### 1.6 Stock Adjustments (P1)

| ID    | Requirement                                                                 |
| ----- | --------------------------------------------------------------------------- |
| FR-601| Adjustments are documents with draft → submitted → approved → posted flow. |
| FR-602| Posting applies the delta to balance + ledger atomically.                   |
| FR-603| Posting accepts an Idempotency-Key; same-key retries return the original result without repeating effects. |
| FR-604| Creator cannot approve their own adjustment (self-approval blocked).       |

### 1.7 Procurement — Purchase Orders (P1)

| ID    | Requirement                                                                 |
| ----- | --------------------------------------------------------------------------- |
| FR-701| PO documents: draft → submitted → approved/rejected → (partially) received
           → closed/cancelled. State transitions validated server-side.         |
| FR-702| PO items reference product + ordered qty + unit cost; posted good GRN
           quantity uses PO line cost for weighted-average valuation.            |
| FR-703| Only approved POs can be received against; only the same organization's
           products/suppliers may appear on a PO.                              |
| FR-704| Cancellation is blocked once any quantity has been received.                |
| FR-705| Approval requires `purchase.approve` permission; self-approval blocked.    |

### 1.8 Goods Receiving (P1)

| ID    | Requirement                                                                 |
| ----- | --------------------------------------------------------------------------- |
| FR-801| GRN references an approved PO; items record received qty + damaged qty.     |
| FR-802| Cumulative received + damaged ≤ ordered qty (over-receiving rejected, per
           ODR default).                                                        |
| FR-803| Posting a GRN increments stock once (idempotent); cancelled/void GRNs do
           not affect stock.                                                    |
| FR-804| Partial receiving: a PO may have multiple GRNs until fully received.        |
| FR-805| PO auto-status: partially received / fully received computed from GRN sums. |

### 1.9 Stock Transfers (P1)

| ID    | Requirement                                                                 |
| ----- | --------------------------------------------------------------------------- |
| FR-901| Transfer workflow: draft → submitted → approved → dispatched → in_transit →
           received. Source/destination must be distinct active warehouses in the
           same organization.                                                    |
| FR-902| Dispatch decrements source balance and books qty as **in-transit** (neither
           source-available nor destination stock).                              |
| FR-903| Receive increments destination balance and clears the in-transit qty.       |
| FR-904| A transfer cannot be dispatched twice; cannot receive before dispatch.     |
| FR-905| Cancellation allowed only before dispatch.                                  |

### 1.10 Stocktaking (P1)

| ID    | Requirement                                                                 |
| ----- | --------------------------------------------------------------------------- |
| FR-1001| Count documents snapshot expected balances; staff record counted quantities.|
| FR-1002| Variance per product = counted − expected; reconciliation generates an
           approved adjustment applying the variance.                        |
| FR-1003| During an open count, stock operations for counted products/warehouse may
           proceed but variances are computed against the snapshot (documented
           limitation; freeze option deferred to V2).                          |

### 1.11 Reports & Dashboard (P2)

| ID    | Requirement                                                                 |
| ----- | --------------------------------------------------------------------------- |
| FR-1101| Dashboard aggregates: total products, warehouses, stock value (qty × unit
            cost at product level for V1), low-stock count, pending POs/transfers,
            recent movements.                                                  |
| FR-1102| Reports: inventory valuation, stock movements, purchase summary, stock
            aging (days since last receipt), low stock. All filterable by
            warehouse/branch/date and exportable as CSV.                      |
| FR-1103| Report totals must reconcile with ledger data (reconciliation test).    |

### 1.12 Audit Trail & Notifications (P1)

| ID    | Requirement                                                                 |
| ----- | --------------------------------------------------------------------------- |
| FR-1201| Every mutating action writes an audit log (actor, action, entity, before/after
            summary, timestamp, request id).                                    |
| FR-1202| Audit logs are append-only, organization-scoped, filterable; `audit.read`
            permission required.                                                |
| FR-1203| Approvers are notified (in-app list) of documents awaiting approval.     |

---

## 2. External Interface Requirements

| Interface    | Requirement                                                          |
| ------------ | -------------------------------------------------------------------- |
| REST API     | Versioned `/api/v1`; JSON; standard success/error envelope; pagination |
| Cookie auth  | `stockflow_session` HttpOnly cookie; CSRF protection for mutations   |
| Idempotency  | Mutating workflow endpoints accept `Idempotency-Key` header          |
| Database     | PostgreSQL 19+; TIMESTAMPTZ; NUMERIC(18,3) quantities                |
| Docker       | `docker compose up` runs api, web, postgres                          |

---

## 3. Non-Functional Requirements (verifiable)

| ID    | Requirement                                                                    |
| ----- | ------------------------------------------------------------------------------ |
| NFR-01| Under 50 concurrent receipts on the same product, stock never goes negative and
           final balance equals expected sum (integration test).                    |
| NFR-02| Ledger-derived balance == stored balance after every test scenario (SQL check). |
| NFR-03| p95 API latency ≤ 500 ms for list endpoints on 100k-row dataset (local).       |
| NFR-04| TypeScript `tsc --noEmit` strict passes with zero errors in CI.                 |
| NFR-05| Duplicate successful workflow mutations with the same Idempotency-Key return the original result and create no duplicate effects; rejected requests remain retryable. |
| NFR-06| All security test cases in 08-SECURITY.md §6 pass.                               |

---

## 4. Constraints

- Runtime: Bun (backend); Node-compatible tooling where Bun lacks parity.
- ORM: Drizzle with raw SQL escape hatch for `FOR UPDATE` and locking.
- No microservices; no external message broker in V1 (notifications are
  in-app, outbox optional).
- Windows dev machine: all scripts must run on Windows + Docker.

---

## 5. Acceptance

This SRS is accepted when the owner has reviewed FR/NFR sections and Gate 0 is
signed off (see `12-PHASE-GATES.md`).
