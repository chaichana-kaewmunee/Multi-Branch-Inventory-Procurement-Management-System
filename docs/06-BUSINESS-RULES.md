# STOCKFLOW — Business Rules & Domain Model

**Status:** v1.0.0 — Implemented (Baseline Spec)
Rules are numbered **BR-xxx** and are normative for implementation and tests.

---

## 1. Domain Concepts

| Concept            | Meaning                                                        |
| ------------------ | -------------------------------------------------------------- |
| Organization (tenant) | Isolated business data boundary                             |
| Branch             | Physical business unit; groups warehouses                     |
| Warehouse          | Stock-keeping location; balances are per warehouse           |
| Product            | Item identified by SKU within the org                         |
| Stock Balance      | Current quantity + in-transit quantity per (warehouse, product) |
| Stock Movement     | Immutable ledger entry of a quantity change (signed)         |
| Source Document    | The document causing a movement (GRN, transfer, adjustment…)  |
| Document           | Stateful workflow object (PO, GRN, transfer, adjustment, count) |

---

## 2. Inventory Rules

| ID     | Rule                                                                    |
| ------ | ----------------------------------------------------------------------- |
| BR-001 | Stock quantity can never be negative (application check + DB CHECK).   |
| BR-002 | Every quantity change creates exactly one ledger entry, in the same
           transaction as the balance update.                                  |
| BR-003 | Ledger entries are immutable; no UPDATE/DELETE on `stock_movements`
           (enforced by revoke of UPDATE/DELETE at DB level + app policy).      |
| BR-004 | Corrections are only possible via a new document (adjustment, reversal).|
| BR-005 | `available = quantity − reserved` (V1: reserved always 0; field exists
           for forward-compatibility).                                          |
| BR-006 | A movement must reference a source document (reference_type + id).     |
| BR-007 | Balance can always be re-derived from the ledger (reconciliation BR-021).|
| BR-008 | Balances are keyed by (warehouse, product) — one row per pair.         |
| BR-009 | In-transit quantity (dispatched, not yet received) is neither available
           in the source nor visible in the destination balance.               |
| BR-010 | Low stock: `quantity ≤ reorder_point` (reorder_point > 0) flags the item.|

---

## 3. Document Workflow Rules (shared)

| ID     | Rule                                                                    |
| ------ | ----------------------------------------------------------------------- |
| BR-020 | Documents follow fixed state machines (§6); only listed transitions are
           legal, checked server-side with the row locked.                      |
| BR-021 | State transitions and stock effects happen atomically in one DB
           transaction.                                                        |
| BR-022 | A document in a terminal state (posted, cancelled, received…) accepts no
           further transitions except none.                                     |
| BR-023 | Posting endpoints are idempotent; a replay has no additional effect.   |
| BR-024 | The creator of a document cannot approve it (separation of duties),
           unless the owner configures otherwise (ODR-09).                     |
| BR-025 | Document numbers are unique per organization, format `PREFIX-YYYY-NNNNNN`,
           assigned from `document_counters` with row lock inside the creating
           transaction.                                                        |
| BR-026 | All mutating actions write an audit log entry in the same transaction. |
| BR-027 | Only active organizations can perform document operations; suspended
           orgs are read-only.                                                 |

---

## 4. Approval Rules

| ID     | Rule                                                                    |
| ------ | ----------------------------------------------------------------------- |
| BR-030 | Approval requires the specific permission (e.g. `purchase.approve`).   |
| BR-031 | Approvers act only within their branch scope (if scoped).              |
| BR-032 | Rejection returns the document to a terminal `rejected` state with a
           reason; it cannot be resubmitted (create a new document).           |
| BR-033 | Single-step approval in V1 (ODR-08); multi-step configurable later.    |

---

## 5. Quantity Rules

| ID     | Rule                                                                    |
| ------ | ----------------------------------------------------------------------- |
| BR-040 | Quantities are NUMERIC(18,3); > 0 for ordered/transfer quantities.     |
| BR-041 | Receiving/adjustment deltas may be negative only where semantically valid
           (adjustment decrease).                                              |
| BR-042 | Over-receiving a PO line is rejected: `Σ received + Σ damaged ≤ ordered`.|
| BR-043 | Damaged quantity counts toward the received amount and enters stock
           (V1 simplification; revisit ODR-16).                                |
| BR-044 | Transfer dispatch requires `quantity ≥ transfer qty` at source.        |
| BR-045 | Rounding: quantities use 3 decimals; money 2 decimals, half-up at the
           document level.                                                      |

---

## 6. State Machines

### Purchase Order
```
draft ──submit──▶ submitted ──approve──▶ approved ──GRN posted──▶ partially_received
                     │ reject                │                        │ last GRN posted
                     ▼                       │ cancel (no receipts)    ▼
                  rejected ◀──────────── cancelled ◀────────  fully_received
                                                                     │ close
                                                                     ▼
                                                                  closed
```

### Goods Receipt Note
```
draft ──▶ recorded ──post──▶ posted (immutable, stock applied)
              │ cancel (before post)
              ▼
          cancelled
```

### Inventory Adjustment
```
draft ──submit──▶ submitted ──approve──▶ approved ──post──▶ posted
                     │ reject                                    (stock applied)
                     ▼
                 rejected
```

### Stock Transfer
```
draft ──submit──▶ submitted ──approve──▶ approved ──dispatch──▶ dispatched
                     │ reject               │ cancel                │ (in_transit auto)
                     ▼                      ▼                      ▼
                 rejected              cancelled ──────────  in_transit ──receive──▶ received
```
Notes: dispatch sets `in_transit_quantity` on the **source** balance row and
writes a negative `transfer_dispatch` movement at source. `in_transit` is a
derived status between dispatch and receive. Receive writes a positive
`transfer_receive` movement at destination and clears in-transit. In V1 the
destination balance row only exists after receive; a dedicated "in-transit
report" reads from open transfers.

### Stock Count
```
draft ──▶ counting ──submit──▶ submitted ──reconcile──▶ reconciled
              │ cancel                                        (creates adjustment doc)
              ▼
          cancelled
```

---

## 7. Permission Catalog (system-seeded)

| Code                       | Grants                              |
| -------------------------- | ----------------------------------- |
| product.read / create / update / delete | catalog management    |
| warehouse.read / manage    | warehouse administration            |
| inventory.read             | balances, movements, reports read    |
| inventory.adjust.create / approve / post | adjustment workflow   |
| supplier.read / manage     | supplier master                     |
| purchase.read / create / update / approve | PO workflow         |
| receiving.read / create / post | GRN workflow                     |
| transfer.read / create / approve / dispatch / receive | transfer workflow |
| count.read / create / update / reconcile | stocktaking        |
| member.read / manage       | membership administration           |
| role.read / manage         | role administration                 |
| branch.manage              | branch administration               |
| report.read                | reports & dashboard                 |
| audit.read                 | audit trail                         |

Default roles (system-seeded per org):
- **owner**: all permissions + `member.manage`
- **admin**: everything except removing owners (has member.manage)
- **manager**: product/inventory/purchase/receiving/transfer/count approvals
- **staff**: create/read documents, dispatch/receive transfers
- **auditor**: read-only incl. audit.read, report.read

---

## 8. Calculation Rules

| ID     | Rule                                                                    |
| ------ | ----------------------------------------------------------------------- |
| BR-050 | PO received % = Σ posted GRN received / Σ ordered; ≥ 1 line fully
           received → `partially_received`; all lines complete → `fully_received`.|
| BR-051 | Stock value (V1) = Σ (balance.quantity × product.unit_cost). Costing
           method (WAC) deferred per ODR-07.                                    |
| BR-052 | Stock aging bucket by days since last `receipt` movement of the product
           (0–30, 31–60, 61–90, 90+).                                           |
| BR-053 | Count variance = counted − expected (snapshot at count creation).      |

---

## 9. Multi-Tenancy Rules

| ID     | Rule                                                                    |
| ------ | ----------------------------------------------------------------------- |
| BR-060 | Every tenant query is scoped by the session's active organization.      |
| BR-061 | IDs from another tenant resolve to 404 (do not confirm existence).     |
| BR-062 | Composite FKs guarantee same-tenant references at the DB level.        |
| BR-063 | Cross-branch access (scoped user touching out-of-scope branch data) →
           403.                                                                 |

---

## 10. Open Rule Questions (owner to confirm)

1. BR-043: damaged goods entering stock as normal quantity — acceptable for V1?
2. BR-010: is `quantity ≤ reorder_point` the right trigger (vs `<`)?
3. BR-024: confirm self-approval is blocked for PO, transfer and adjustment.
4. Should a fully received PO auto-close, or stay `fully_received` until a
   user closes it? (Default: stays; manual close only.)
