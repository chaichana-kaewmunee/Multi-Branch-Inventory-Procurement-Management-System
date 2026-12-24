# STOCKFLOW — API Specification

**Status:** v1.0.0 — Implemented (Baseline Spec)
**Base URL:** `/api/v1` · **Format:** JSON · **Auth:** session cookie
**Validation:** Elysia TypeBox schemas at the boundary; OpenAPI generated.

---

## 1. Conventions

**Success envelope**
```json
{ "success": true, "data": { } }
```
List responses:
```json
{ "success": true, "data": { "items": [ ], "page": 1, "limit": 20, "total": 134 } }
```

**Error envelope**
```json
{ "success": false, "error": { "code": "INSUFFICIENT_STOCK", "message": "Available stock is insufficient" } }
```

Common error codes: `VALIDATION_ERROR` (422), `UNAUTHENTICATED` (401),
`FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT`/domain codes (409),
`IDEMPOTENCY_KEY_REUSED` (409), `RATE_LIMITED` (429), `INTERNAL_ERROR` (500).

**Pagination:** `?page=1&limit=20` (limit ≤ 100), sorted by created_at DESC
unless noted.

**Idempotency:** workflow `POST` endpoints for posting, submitting, approving,
rejecting, dispatching, receiving, reconciling, and cancelling accept an optional
`Idempotency-Key` (maximum 200 characters). A retry with the same key and request
returns the original result without repeating effects. Reusing the key for a
different endpoint or request after a successful result is cached returns
`IDEMPOTENCY_KEY_REUSED` (409). Without a key, ordinary state-transition checks
apply. Only successful mutations are cached; validation, state-transition, and
other domain failures do not consume the key and are evaluated again on retry.
Transaction failures roll back both the mutation and the idempotency record, so
a retry may be attempted.

**Request limits:** JSON request bodies are limited to 1 MiB. Transfer creation
accepts 1–100 line items.

**Tenant context:** no endpoint accepts `organization_id`; the active
organization comes from the session (`X-Active-Organization` header or session
field, resolved through membership).

---

## 2. Authentication

| Method | Path              | Body                        | Result                |
| ------ | ----------------- | --------------------------- | --------------------- |
| POST   | /auth/register    | email, password, displayName | user + session        |
| POST   | /auth/login       | email, password             | session cookie        |
| POST   | /auth/logout      | –                           | revoked session       |
| GET    | /auth/me          | –                           | user + memberships + permissions + active org |
| GET    | /auth/sessions    | –                           | active session list   |
| DELETE | /auth/sessions/:id| –                           | revoke one session    |

### GET /auth/me (shape)
```json
{
  "success": true,
  "data": {
    "user": { "id": "…", "email": "…", "displayName": "…" },
    "organizations": [
      { "id": "…", "name": "…", "slug": "…", "isOwner": true }
    ],
    "activeOrganization": { "id": "…", "branches": [ ], "permissions": ["product.read", "inventory.read", "…"] }
  }
}
```
`permissions` is the effective union over all membership roles (plus branch
scope list). The frontend uses this for permission-aware UI.

---

## 3. Organizations & Members

| Method | Path                          | Permission        |
| ------ | ----------------------------- | ----------------- |
| GET    | /organizations                | –                 |
| POST   | /organizations                | authenticated     |
| GET    | /organizations/:id            | member            |
| PATCH  | /organizations/:id            | org.admin         |
| POST   | /organizations/:id/activate   | – (switch active org) |
| GET    | /members                       | member.read       |
| POST   | /members/invite                | member.manage     |
| PATCH  | /members/:id                   | member.manage     |
| PUT   | /members/:id/roles             | member.manage     |
| DELETE | /members/:id                   | member.manage (not last owner) |
| GET    | /roles                         | role.read         |
| GET    | /branches · POST /branches     | branch.manage     |
| GET    | /warehouses (list is public to members; mutations need warehouse.manage) | |

**Invite flow (V1, no email):** `POST /api/v1/users/invite` validates caller permissions/branches/role and returns a uniform `202 Accepted` (`{ accepted: true }`) to prevent cross-tenant email enumeration; for active users not yet in the organization, it creates an `invited` membership + roles + branch scope which the user can accept via `/api/v1/organizations/:id/accept`. `POST /api/v1/users/:id/unlock` clears login lockouts only for `active` members of the organization.

---

## 4. Products & Catalog

| Method | Path                          | Permission       |
| ------ | ----------------------------- | ---------------- |
| GET    | /products?search=&categoryId=&status=&page=&limit= | product.read |
| POST   | /products                     | product.create  |
| GET    | /products/:id                 | product.read    |
| PATCH  | /products/:id                 | product.update  |
| DELETE | /products/:id                  | product.delete (soft-deactivate) |
| GET    | /products/:id/movements?page=&limit= | product.read |
| GET/POST/PATCH /categories, /units | catalog permissions |

`POST /products` body:
```json
{ "sku": "SKU-001", "name": "…", "categoryId": "…", "unitId": "…", "reorderPoint": 10, "barcode": "…" }
```
Errors: `SKU_DUPLICATE` (409), `VALIDATION_ERROR` (422).

---

## 5. Inventory

| Method | Path                                   | Permission          |
| ------ | -------------------------------------- | ------------------- |
| GET    | /inventory/balances?warehouseId=&branchId=&page=&limit= | inventory.read |
| GET    | /inventory/movements?warehouseId=&productId=&from=&to=&page=&limit= | inventory.read |
| POST   | /adjustments                 | inventory.adjust.create |
| GET    | /adjustments                 | inventory.read     |
| GET    | /adjustments/:id             | inventory.read     |
| POST   | /adjustments/:id/submit      | inventory.adjust.create (creator) |
| POST   | /adjustments/:id/approve     | inventory.adjust.approve (not creator) |
| POST   | /adjustments/:id/reject      | inventory.adjust.approve |
| POST   | /adjustments/:id/post        | inventory.adjust.post (not creator) |
| POST   | /adjustments/:id/cancel      | inventory.adjust.create (draft/submitted) |

`POST /inventory/adjustments` body:
```json
{ "warehouseId": "…", "reason": "Damaged goods", "items": [ { "productId": "…", "countedQuantity": 8 } ] }
```
Posting requires `approved` status (`draft → submitted → approved → posted`) and applies `delta = counted − system` per line: increase → positive movement; decrease → negative movement (rejects if `system + delta < reserved_quantity`).

---

## 6. Procurement — Suppliers & Purchase Orders

| Method | Path                                  | Permission         |
| ------ | ------------------------------------- | ------------------ |
| GET/POST/PATCH /suppliers               | supplier.read / write |
| GET    | /purchase-orders?status=&supplierId=  | purchase.read      |
| POST   | /purchase-orders                      | purchase.create    |
| GET    | /purchase-orders/:id                  | purchase.read      |
| PATCH  | /purchase-orders/:id                  | purchase.update (draft only) |
| POST   | /purchase-orders/:id/submit            | purchase.create (creator) |
| POST   | /purchase-orders/:id/approve           | purchase.approve (not creator) |
| POST   | /purchase-orders/:id/reject            | purchase.approve    |
| POST   | /purchase-orders/:id/cancel            | purchase.create (before any receipt) |

`POST /purchase-orders` body:
```json
{
  "supplierId": "…", "warehouseId": "…", "orderDate": "2025-01-15",
  "expectedDate": "2025-01-20",
  "items": [ { "productId": "…", "orderedQuantity": 100, "unitCost": 12.5 } ]
}
```
Errors: `EMPTY_ITEMS`, `INVALID_STATE_TRANSITION`, `SELF_APPROVAL_BLOCKED`,
`PO_ALREADY_RECEIVED` (cancel), `SUPPLIER_INACTIVE`.

---

## 7. Goods Receiving

| Method | Path                                 | Permission        |
| ------ | ------------------------------------ | ----------------- |
| GET    | /goods-receipts?poId=&warehouseId=   | receiving.read    |
| POST   | /goods-receipts                      | receiving.create  |
| GET    | /goods-receipts/:id                  | receiving.read    |
| POST   | /goods-receipts/:id/post             | receiving.post    |
| POST   | /goods-receipts/:id/cancel           | receiving.create (before posting) |

`POST /goods-receipts` body:
```json
{ "poId": "…", "warehouseId": "…", "receivedDate": "2025-01-18",
  "notes": "…",
  "items": [ { "poItemId": "…", "receivedQuantity": 80, "damagedQuantity": 2 } ] }
```
Rules (server-side): PO must be `approved|partially_received`; per PO line
`Σ(received) + Σ(damaged) ≤ ordered` else `OVER_RECEIVE_REJECTED`; GRN status
`recorded` until `post`, which applies stock once (idempotent).
`damaged` quantity counts toward the PO receipt total but is excluded from
sellable on-hand stock and valuation. It remains recorded on the GRN for audit;
quarantine and supplier-claim workflows are deferred per ODR-16.

---

## 8. Stock Transfers

| Method | Path                                    | Permission          |
| ------ | --------------------------------------- | -------------------- |
| GET    | /transfers                         | transfer.read        |
| POST   | /transfers                         | transfer.create      |
| GET    | /transfers/:id                     | transfer.read        |
| POST   | /transfers/:id/submit              | transfer.create (creator) |
| POST   | /transfers/:id/approve             | transfer.approve (not creator) |
| POST   | /transfers/:id/reject              | transfer.approve     |
| POST   | /transfers/:id/dispatch            | transfer.dispatch    |
| POST   | /transfers/:id/receive             | transfer.receive     |
| POST   | /transfers/:id/cancel              | transfer.create (before dispatch) |

`POST /stock-transfers` body:
```json
{ "fromWarehouseId": "…", "toWarehouseId": "…",
  "items": [ { "productId": "…", "quantity": 20 } ] }
```
Dispatch: locks source balances, validates availability, writes
`transfer_dispatch` movement (−qty) and moves qty to `in_transit_quantity` of
the source row. Receive: writes `transfer_receive` movement (+qty) on the
destination row and clears in-transit. Same warehouse → `SAME_WAREHOUSE`.

---

## 9. Stocktaking

| Method | Path                                      | Permission         |
| ------ | ----------------------------------------- | ------------------ |
| GET/POST /stock-counts                       | count.read / count.create |
| GET    | /stock-counts/:id                         | count.read         |
| POST   | /stock-counts/:id/submit                  | count.create       |
| POST   | /stock-counts/:id/items                    | count.update (record counts) |
| POST   | /stock-counts/:id/reconcile               | count.reconcile → creates adjustment → approval flow |

V1 variance handling: on submit, variance per line is computed against the
snapshot `expected_quantity`; reconciliation generates an inventory adjustment
document (which then follows the normal approve/post flow).

---

## 10. Reports

| Method | Path                          | Params                       |
| ------ | ----------------------------- | ---------------------------- |
| GET    | /reports/dashboard            | –                            |
| GET    | /reports/inventory-valuation  | warehouseId?, branchId?      |
| GET    | /reports/stock-movements      | warehouseId?, productId?, from, to |
| GET    | /reports/purchase-summary     | supplierId?, from, to        |
| GET    | /reports/stock-aging          | warehouseId?, asOf           |
| GET    | /reports/low-stock            | warehouseId?                 |
| GET    | /reports/inventory-valuation?format=csv … (all reports: `format=csv`) |

Permission: `report.read` (+ auditor role). CSV export: same data, streamable.

---

## 11. Audit & Notifications

| Method | Path                                 | Permission    |
| ------ | ------------------------------------ | ------------- |
| GET    | /audit-logs?entityType=&entityId=&userId=&from=&to= | audit.read |
| GET    | /notifications                       | authenticated |
| POST   | /notifications/:id/read               | owner of notification |
| POST   | /audit/reconcile                      | system admin — runs ledger↔balance reconciliation, returns mismatches |

---

## 12. Health (unauthenticated)

| Method | Path           | Purpose                    |
| ------ | -------------- | -------------------------- |
| GET    | /health/live   | process is up              |
| GET    | /health/ready  | DB reachable, migrations applied |

---

## 13. Versioning Policy

- Breaking changes → `/api/v2`; additive fields allowed within v1.
- OpenAPI document generated from Elysia schemas, served at `/openapi.json`,
  used by CI contract checks and the `packages/contracts` types.
