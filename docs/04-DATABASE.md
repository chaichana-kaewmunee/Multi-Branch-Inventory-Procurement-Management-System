# STOCKFLOW — Database Design & ERD

**Status:** v1.0.0 — Implemented (Baseline Spec)
**DBMS:** PostgreSQL 17 · **ORM:** Drizzle (migrations generated from schema)

---

## 1. Tenancy Model

Shared database, shared schema. Every tenant-owned table has `organization_id`
NOT NULL. Composite foreign keys force referenced rows into the same tenant.
Application always sets `organization_id` from the session context; it is
never taken from client input.

---

## 2. ER Diagram (Mermaid)

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ BRANCHES : "has"
    ORGANIZATIONS ||--o{ MEMBERSHIPS : "has"
    USERS ||--o{ MEMBERSHIPS : "joins via"
    MEMBERSHIPS ||--o{ MEMBERSHIP_ROLES : "grants"
    ROLES ||--o{ MEMBERSHIP_ROLES : "used by"
    ROLES ||--o{ ROLE_PERMISSIONS : "has"
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : "granted"
    MEMBERSHIPS ||--o{ USER_BRANCH_ACCESS : "scoped by"
    BRANCHES ||--o{ USER_BRANCH_ACCESS : "covers"
    ORGANIZATIONS ||--o{ PRODUCT_CATEGORIES : "owns"
    ORGANIZATIONS ||--o{ PRODUCT_UNITS : "owns"
    PRODUCT_CATEGORIES ||--o{ PRODUCTS : "classifies"
    PRODUCT_UNITS ||--o{ PRODUCTS : "measured in"
    BRANCHES ||--o{ WAREHOUSES : "hosts"
    ORGANIZATIONS ||--o{ SUPPLIERS : "owns"
    WAREHOUSES ||--o{ STOCK_BALANCES : "holds"
    PRODUCTS ||--o{ STOCK_BALANCES : "stocked as"
    WAREHOUSES ||--o{ STOCK_MOVEMENTS : "records"
    PRODUCTS ||--o{ STOCK_MOVEMENTS : "records"
    ORGANIZATIONS ||--o{ PURCHASE_ORDERS : "issues"
    SUPPLIERS ||--o{ PURCHASE_ORDERS : "fulfills"
    WAREHOUSES ||--o{ PURCHASE_ORDERS : "destined for"
    PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_ITEMS : "contains"
    PRODUCTS ||--o{ PURCHASE_ORDER_ITEMS : "ordered"
    PURCHASE_ORDERS ||--o{ GOODS_RECEIPTS : "received via"
    WAREHOUSES ||--o{ GOODS_RECEIPTS : "into"
    GOODS_RECEIPTS ||--o{ GOODS_RECEIPT_ITEMS : "contains"
    ORGANIZATIONS ||--o{ STOCK_TRANSFERS : "owns"
    WAREHOUSES ||--o{ STOCK_TRANSFERS : "source"
    STOCK_TRANSFERS ||--o{ STOCK_TRANSFER_ITEMS : "contains"
    PRODUCTS ||--o{ STOCK_TRANSFER_ITEMS : "moved"
    WAREHOUSES ||--o{ STOCK_COUNTS : "counts"
    STOCK_COUNTS ||--o{ STOCK_COUNT_ITEMS : "contains"
    ORGANIZATIONS ||--o{ AUDIT_LOGS : "records"
    USERS ||--o{ AUDIT_LOGS : "performs"
    USERS ||--o{ SESSIONS : "owns"
```

---

## 3. Table Catalog

### A. Organization & Identity

| Table                | Purpose                                   |
| -------------------- | ----------------------------------------- |
| organizations        | Tenants                                   |
| branches             | Branches per organization                 |
| users                | Global user accounts (email unique)       |
| memberships          | user × organization, status               |
| roles                | Role catalog per organization (or system) |
| permissions          | Permission catalog (system-seeded)        |
| role_permissions     | role × permission                         |
| membership_roles     | membership × role                         |
| user_branch_access   | Branch scope per membership               |
| sessions             | Auth sessions (hashed token, expiry, UA)  |

### B. Product & Warehouse

| Table                | Purpose                                    |
| -------------------- | ------------------------------------------ |
| product_categories   | Category tree (V1: flat, parent optional)  |
| product_units        | Units of measure                           |
| products             | Product master; SKU unique per org         |
| warehouses           | Warehouses; optional branch                |
| warehouse_locations  | Bin/shelf reference data                   |
| suppliers            | Supplier master                            |

### C. Inventory

| Table                  | Purpose                                       |
| ---------------------- | --------------------------------------------- |
| stock_balances         | Current qty + in_transit_qty per (wh, product)|
| stock_movements        | Append-only ledger                            |
| inventory_adjustments  | Adjustment documents (approval flow)          |
| inventory_adjustment_items | Adjustment lines                          |
| stock_counts           | Stocktaking documents                          |
| stock_count_items      | Counted lines + variance                       |

### D. Procurement & Receiving

| Table                  | Purpose                              |
| ---------------------- | ------------------------------------ |
| purchase_orders        | PO header + status                   |
| purchase_order_items   | PO lines (qty, unit_cost)           |
| goods_receipts         | GRN header (refs PO + warehouse)     |
| goods_receipt_items    | GRN lines (received, damaged)        |

### E. Transfer

| Table                  | Purpose                                 |
| ---------------------- | --------------------------------------- |
| stock_transfers        | Transfer header + status + from/to      |
| stock_transfer_items   | Lines                                   |
| stock_transfer_events  | State history (audit-friendly)          |

### F. Audit & System

| Table            | Purpose                            |
| ---------------- | ---------------------------------- |
| audit_logs       | Append-only action history         |
| notifications    | In-app notifications (approvals)   |
| idempotency_keys | Idempotency-Key cache/status       |
| document_counters| Per-org, per-year, per-doc number sequence (row-locked) |

---

## 4. Column-Level Design (core tables)

Key columns only; all tables also have `created_at TIMESTAMPTZ NOT NULL
DEFAULT now()`. Tenant tables carry `organization_id UUID NOT NULL`.

### organizations
```
id UUID PK
name VARCHAR(200) NOT NULL
slug VARCHAR(100) NOT NULL UNIQUE
status VARCHAR(20) NOT NULL DEFAULT 'active'   -- active | suspended
base_currency CHAR(3) NOT NULL DEFAULT 'THB'
```

### users
```
id UUID PK
email CITEXT NOT NULL UNIQUE  (or VARCHAR + lower index)
password_hash TEXT NOT NULL          -- Argon2id
display_name VARCHAR(200) NOT NULL
is_system_admin BOOLEAN NOT NULL DEFAULT FALSE
status VARCHAR(20) NOT NULL DEFAULT 'active'
failed_login_count INT, locked_until TIMESTAMPTZ NULL
```

### memberships
```
id UUID PK
organization_id FK → organizations
user_id FK → users
status VARCHAR(20)   -- active | invited | disabled
is_owner BOOLEAN NOT NULL DEFAULT FALSE
UNIQUE (organization_id, user_id)
```

### roles / permissions / role_permissions / membership_roles
```
roles:        id, organization_id NULL (NULL = system role), code, name, is_system
permissions:  id, code UNIQUE (e.g. 'product.create'), module, description
role_permissions: role_id, permission_id (PK composite)
membership_roles: membership_id, role_id (PK composite)
```

### user_branch_access
```
membership_id FK, branch_id FK, PK (membership_id, branch_id)
UNIQUE (membership_id, branch_id)
-- absence of rows = access to all branches (handled in app logic)
```

### sessions
```
id UUID PK
user_id FK → users
token_hash BYTEA/TEXT NOT NULL UNIQUE   -- SHA-256 of opaque token
created_at, expires_at TIMESTAMPTZ NOT NULL
revoked_at TIMESTAMPTZ NULL
last_seen_at TIMESTAMPTZ, ip INET, user_agent TEXT
active_organization_id FK → organizations NULL
```

### branches
```
id UUID PK, organization_id FK
code VARCHAR(20), name VARCHAR(200)
UNIQUE (organization_id, code)
```

### product_categories
```
id UUID PK, organization_id FK
name VARCHAR(200), parent_id FK NULL → product_categories
UNIQUE (organization_id, name)
```

### product_units
```
id UUID PK, organization_id FK
code VARCHAR(20)  -- e.g. PCS, BOX, KG
name VARCHAR(100)
UNIQUE (organization_id, code)
```

### products
```
id UUID PK, organization_id FK
sku VARCHAR(100) NOT NULL
barcode VARCHAR(100) NULL
name VARCHAR(255) NOT NULL
category_id FK NULL → product_categories
unit_id FK → product_units
reorder_point NUMERIC(18,3) NOT NULL DEFAULT 0
unit_cost NUMERIC(18,3) NOT NULL DEFAULT 0     -- fallback cost for first balance cost (ODR-07)
status VARCHAR(20) NOT NULL DEFAULT 'active'   -- active | inactive
UNIQUE (organization_id, sku)
```

### warehouses
```
id UUID PK, organization_id FK, branch_id FK NULL → branches
code VARCHAR(20), name VARCHAR(200)
status VARCHAR(20) NOT NULL DEFAULT 'active'
UNIQUE (organization_id, code)
```

### warehouse_locations
```
id UUID PK, warehouse_id FK, code VARCHAR(50), name VARCHAR(200)
UNIQUE (warehouse_id, code)
```

### suppliers
```
id UUID PK, organization_id FK
code VARCHAR(20), name VARCHAR(200), contact_name, phone, email, address TEXT
status VARCHAR(20) DEFAULT 'active'
UNIQUE (organization_id, code)
```

### stock_balances
```
id UUID PK, organization_id FK
warehouse_id FK, product_id FK
quantity NUMERIC(18,3) NOT NULL DEFAULT 0 CHECK (quantity >= 0)
unit_cost NUMERIC(21,6) NULL CHECK (unit_cost IS NULL OR unit_cost >= 0)
CHECK (quantity = 0 OR unit_cost IS NOT NULL)
reserved_quantity NUMERIC(18,3) NOT NULL DEFAULT 0
version INT NOT NULL DEFAULT 1
UNIQUE (warehouse_id, product_id)
```
`unit_cost` is the moving weighted-average cost for this product in this
warehouse. A first positive adjustment falls back to `products.unit_cost`;
receipts use their supplied cost, and issues retain the current balance WAC.
For incoming quantity `q` at unit cost `c`, the balance stores
`ROUND((old_quantity × old_WAC + q × c) / (old_quantity + q), 6)`.

### stock_movements  (append-only)
```
id UUID PK, organization_id FK
warehouse_id FK, product_id FK
movement_type VARCHAR(30) NOT NULL
  -- receipt | issue | transfer_out | transfer_in | transfer_dispatch
  -- transfer_receive | adjustment_increase | adjustment_decrease
quantity NUMERIC(18,3) NOT NULL CHECK (quantity <> 0)  -- signed (+in/−out)
unit_cost NUMERIC(21,6) NULL                      -- NULL only on legacy rows
reference_type VARCHAR(50) NOT NULL               -- goods_receipt | stock_transfer | adjustment …
reference_id UUID NOT NULL
occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
created_by UUID FK → users
```
New movement rows require a non-negative `unit_cost`; the check is `NOT VALID`
to preserve immutable historical movements that predate cost tracking. GRN
receipts use PO line cost, damaged quantities are excluded from movement and
on-hand stock, and transfer-in movements carry the dispatch movement's cost.
Index: `(warehouse_id, product_id, created_at)` plus reference and organization
time indexes.

### inventory_adjustments (+ items)
```
header: id, organization_id, warehouse_id, doc_number, status
  (draft|submitted|approved|rejected|posted|cancelled), reason TEXT,
  requested_by, approved_by, posted_at
items:  adjustment_id, product_id, counted_quantity NUMERIC(18,3),
        system_quantity NUMERIC(18,3), delta = counted − system
```

### purchase_orders (+ items)
```
header: id, organization_id, supplier_id, warehouse_id, doc_number,
  status (draft|submitted|approved|rejected|partially_received|
          fully_received|closed|cancelled),
  order_date DATE, expected_date DATE NULL, notes,
  created_by, approved_by, approved_at, subtotal NUMERIC(18,2) computed
items:  id, po_id, product_id, ordered_quantity NUMERIC(18,3) CHECK (> 0),
        unit_cost NUMERIC(18,3), received_quantity NUMERIC(18,3) DEFAULT 0,
        damaged_quantity NUMERIC(18,3) DEFAULT 0,
        UNIQE (po_id, product_id)
```

### goods_receipts (+ items)
```
header: id, organization_id, po_id, warehouse_id, doc_number,
  status (draft|recorded|posted|cancelled), received_date, notes,
  received_by, posted_by, posted_at
items:  id, grn_id, po_item_id FK, product_id,
  received_quantity CHECK (>= 0), damaged_quantity CHECK (>= 0)
```

### stock_transfers (+ items, events)
```
header: id, organization_id, from_warehouse_id, to_warehouse_id,
  doc_number, status (draft|submitted|approved|dispatched|in_transit|
  received|cancelled), notes, created_by, approved_by, dispatched_by,
  received_by, timestamps per step
items:  id, transfer_id, product_id, quantity CHECK (> 0)
events: id, transfer_id, event VARCHAR, actor_id, occurred_at, note
```

### stock_counts (+ items)
```
header: id, organization_id, warehouse_id, doc_number,
  status (draft|counting|submitted|reconciled|cancelled),
  counted_by, reconciled_by, adjustment_id NULL → inventory_adjustments
items:  id, count_id, product_id, expected_quantity, counted_quantity NULL,
        variance = counted − expected (computed on submit)
```

### audit_logs
```
id BIGSERIAL PK, organization_id FK NULL (null = platform-level)
user_id FK NULL, action VARCHAR(100)      -- product.create, grn.post …
entity_type VARCHAR(50), entity_id UUID
summary JSONB                            -- { field: { before, after } } (bounded)
request_id UUID, ip INET, created_at
Index: (organization_id, entity_type, entity_id), (organization_id, created_at DESC)
```

### notifications
```
id, organization_id, user_id, type, title, body, link, read_at NULL, created_at
```

### idempotency_keys
```
id UUID PK, organization_id UUID, request_key VARCHAR(200), endpoint VARCHAR(200),
request_hash TEXT NULL, response_code INTEGER, response_body TEXT,
created_at TIMESTAMPTZ, expires_at TIMESTAMPTZ NOT NULL
UNIQUE (organization_id, request_key)
```
`request_hash` is nullable for compatibility with pre-existing records; requests
whose stored hash is absent are rejected rather than replayed.
Apply migration `0017_idempotency_request_hash.sql` before starting application
instances that write `request_hash`. During a mixed-version rollout, older
instances may still create rows with a null hash; retries that reach the new
application will safely fail with `IDEMPOTENCY_KEY_REUSED`.
Responses expire 30 days after creation. Replay lazily deletes an expired key;
the daily `bun run db:idempotency:prune` operation removes remaining expired
rows in bounded, lock-skipping batches.

Apply migration `0018_inventory_wac_and_tenant_constraints.sql` before
deploying code that writes WAC. It seeds existing balance WAC from
`products.unit_cost`; historical movement rows remain unchanged and retain a
NULL cost because the ledger is append-only. The migration also adds
cross-organization composite constraints for category, warehouse, adjustment,
stock count, PO, and GRN relationships.

### document_counters
```
organization_id, doc_type, year, last_number INT
PK (organization_id, doc_type, year)
-- incremented inside the posting transaction with FOR UPDATE → gapless per org
```

---

## 5. Cross-Tenant Integrity (composite FK pattern)

Plain `FK (product_id) → products(id)` lets a tenant reference another tenant's
product. To prevent that, add `(organization_id, product_id)` FKs:

```sql
ALTER TABLE purchase_order_items
  ADD CONSTRAINT po_items_product_same_org
  FOREIGN KEY (organization_id, product_id)
  REFERENCES products (organization_id, id) ON DELETE RESTRICT;
```

To make this work, referenced parents need
`UNIQUE (organization_id, id)` in addition to their PK. Apply the same pattern
to: warehouses, products, suppliers, purchase_orders, goods_receipts,
stock_transfers, stock_counts, users(n/a for org). Drizzle supports composite
FKs in schema definitions.

---

## 6. Indexing Plan

| Table             | Index                                                  |
| ----------------- | ------------------------------------------------------ |
| stock_balances    | PK id; UNIQUE (warehouse_id, product_id); (product_id)  |
| stock_movements   | (org, warehouse, product, occurred_at DESC); (reference_id) |
| purchase_orders   | (org, status), (org, supplier_id), (org, created_at DESC) |
| goods_receipts    | (org, po_id), (org, warehouse_id)                      |
| stock_transfers   | (org, status), (org, from_wh), (org, to_wh)            |
| audit_logs        | (org, entity_type, entity_id), (org, created_at DESC)   |
| sessions          | (user_id), (expires_at) for cleanup                     |
| products          | UNIQUE (org, sku); trigram or ILIKE on name for search (V1: ILIKE) |

---

## 7. Migration Policy

- Drizzle Kit generates SQL migrations; committed to `database/migrations/`.
- Forward-only; no destructive edits after a migration ships to a shared env.
- Each migration must run cleanly on an empty database (CI check) and be
  reversible or additive.
- Seeds (roles, permissions, demo org) are separate from migrations.

---

## 8. Reconciliation Query (ledger ↔ balance)

Used by tests and an admin script:

```sql
SELECT b.warehouse_id, b.product_id, b.quantity
FROM stock_balances b
JOIN (
  SELECT warehouse_id, product_id, SUM(quantity) AS ledger_qty
  FROM stock_movements GROUP BY 1, 2
) l USING (warehouse_id, product_id)
WHERE b.quantity <> l.ledger_qty;
-- must always return 0 rows
```

Note: `balance_after` in movements is a denormalized audit snapshot; the source
of truth for reconciliation is `SUM(quantity)` per (warehouse, product).
