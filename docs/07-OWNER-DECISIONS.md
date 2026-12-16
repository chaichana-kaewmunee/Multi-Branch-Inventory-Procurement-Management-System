# STOCKFLOW — Owner Decision Records (ODR)

**Status legend:** `PROPOSED` (needs owner answer) · `ACCEPTED` · `REJECTED`
Gate 0 requires every ODR to be ACCEPTED or REJECTED. Code must not
contradict an ACCEPTED ODR.

---

## How to answer

For each ODR, reply with the number and either **accept the default**,
**choose another option**, or **defer** (with what blocks it).

---

## ODR-01 — Multi-tenancy model
- **Question:** How is tenant data isolated?
- **Default:** Shared database / shared schema, `organization_id` column +
  composite FKs, application-enforced scoping.
- **Alternatives:** schema-per-tenant; database-per-tenant.
- **Consequence if changed:** schema-per-tenant multiplies migration and
  testing effort; RLS optional hardening later.
- **Status:** ACCEPTED (default confirmed by owner)

## ODR-02 — Users and organizations
- **Question:** Can one user account belong to multiple organizations?
- **Default:** Yes; membership table joins them; one active organization per
  session, switchable.
- **Status:** PROPOSED

## ODR-03 — Branches and warehouses
- **Question:** Relationship between branch and warehouse?
- **Default:** A branch may have multiple warehouses; a warehouse belongs to
  at most one branch (nullable). Balances are per warehouse.
- **Status:** ACCEPTED (default confirmed by owner)

## ODR-04 — Quantity precision
- **Question:** Precision for stock quantities?
- **Default:** NUMERIC(18,3) — supports piece counts and fractional units
  (kg, liters).
- **Status:** ACCEPTED (default confirmed by owner)

## ODR-05 — Negative stock
- **Question:** Allow negative stock (backorders)?
- **Default:** Not allowed, at any layer; DB CHECK as backstop.
- **Status:** ACCEPTED (default confirmed by owner)

## ODR-06 — Stock ledger immutability
- **Question:** How are ledger corrections handled?
- **Default:** Append-only; no updates/deletes; corrections via adjustment
  documents only.
- **Status:** ACCEPTED (default confirmed by owner)

## ODR-07 — Inventory costing (WAC)
- **Question:** Implement weighted average cost in V1?
- **Decision:** Implement moving weighted-average cost per product and
  warehouse. Good GRN quantity uses the PO line cost; damaged quantity is not
  added to on-hand stock; transfers carry the source warehouse's WAC; positive
  adjustments use the current WAC, falling back to product unit cost when no
  prior balance cost exists; issues retain the current WAC. All balance and
  ledger cost updates are atomic with the stock posting.
- **Status:** ACCEPTED (owner selected moving weighted average for V1)

## ODR-08 — Approval workflow depth
- **Question:** Single-step or configurable multi-step approvals?
- **Default:** Single-step (submit → approve) in V1; state machine designed so
  a steps table can be added later without schema breakage.
- **Status:** ACCEPTED (confirmed by owner during Gate 4)

## ODR-09 — Self-approval
- **Question:** May a document creator approve their own document?
- **Default:** No, for all documents requiring approval.
- **Status:** ACCEPTED (confirmed by owner during Gate 4; enforced with 409 SELF_APPROVAL_BLOCKED)

## ODR-10 — In-transit inventory
- **Question:** How is dispatched-but-not-received stock represented?
- **Default:** `in_transit_quantity` on the source balance row + transfer
  status; a movement pair (dispatch −, receive +) keeps the ledger consistent;
  destination stock appears only on receive.
- **Status:** PROPOSED

## ODR-11 — Authentication method
- **Question:** Session cookie vs JWT?
- **Default:** Session-based: opaque token, HttpOnly Secure SameSite=Lax
  cookie, server-side revocable, DB session table. CSRF protection via
  double-submit token on mutations.
- **Status:** PROPOSED

## ODR-12 — API style
- **Question:** REST vs RPC-ish endpoints?
- **Default:** REST `/api/v1` with explicit action sub-resources
  (`/po/:id/approve`) for workflow steps; OpenAPI generated.
- **Status:** PROPOSED

## ODR-13 — UI language
- **Question:** Which languages does the UI support?
- **Default:** Thai and English, dictionary-based i18n; all data entered by
  users stays as entered.
- **Status:** PROPOSED

## ODR-14 — Deployment
- **Question:** Target deployment for V1?
- **Default:** Docker Compose (api, web, postgres) — reproducible locally and
  on a single VPS; no k8s in V1.
- **Status:** PROPOSED

## ODR-15 — Architecture style
- **Question:** Modular monolith vs microservices?
- **Default:** Modular monolith with enforced internal module boundaries.
- **Status:** PROPOSED

---

## Decisions added during Phase 0 drafting

## ODR-16 — Damaged goods handling (GRN)
- **Question:** What happens to `damaged_quantity` on a GRN?
- **Decision:** Damaged quantity counts against ordered quantity so it cannot
  be re-received, but is excluded from sellable on-hand stock and inventory
  valuation. The GRN retains the damaged quantity for audit; quarantine,
  disposal, and supplier-claim workflows are deferred.
- **Status:** ACCEPTED (owner confirmed damaged goods are excluded from stock)

## ODR-17 — Purchase requisitions
- **Question:** Include the requisition (PR) stage in V1?
- **Default:** **Defer to V2.** PO starts at draft; requisition adds an extra
  document type and approval path without new core logic.
- **Status:** PROPOSED

## ODR-18 — Stock reservations
- **Question:** Implement reservation/holding in V1?
- **Default:** **Defer to V2.** Schema carries `reserved_quantity` (default 0)
  so adding it later is additive; V1 has no issuing/sales document, so
  reservation has no consumer yet.
- **Status:** PROPOSED

## ODR-19 — Document numbering
- **Question:** How are document numbers generated?
- **Default:** `document_counters` table (org, doc_type, year, last_number)
  incremented with `FOR UPDATE` inside the creating transaction → `PO-2025-000123`,
  gapless per org per year.
- **Status:** ACCEPTED (default confirmed by owner)

## ODR-20 — Soft delete policy
- **Question:** Which entities support soft delete?
- **Default:** Only master data with no ledger effect: products, suppliers,
  warehouses, branches (status → `inactive`). Documents are never deleted —
  they are cancelled. Deletion of a product with non-zero stock anywhere is
  rejected.
- **Status:** ACCEPTED (default confirmed by owner)

## ODR-21 — Rate limiting & lockout
- **Question:** Login protection level?
- **Default:** Rate limit per IP + per account (e.g. 5 failures → 15 min
  lockout); in-memory bucket in V1 (single instance), Redis-backed in V2.
- **Status:** PROPOSED

## ODR-22 — Product variants
- **Question:** Variants (size/color) in V1?
- **Default:** Defer to V2; `products` stays flat.
- **Status:** ACCEPTED (default confirmed by owner)

## ODR-23 — Inter-branch transfer authorization
- **Question:** Which branch scope is required for each transfer action?
- **Default:** Source-branch access is required to create and dispatch a
  transfer; destination-branch access is required to receive it. A source
  branch user may initiate an outbound transfer to another branch, but only
  a destination-branch user may complete receipt.
- **Status:** ACCEPTED (confirmed by owner on 2026-12-15)

## ODR-24 — Idempotency response retention
- **Question:** How long may a completed idempotent request be replayed?
- **Decision:** Retain responses for 30 days. After expiry, the old key is
  removed and may be used for a new request. Expired records are pruned in
  bounded batches, while active row locks are skipped.
- **Status:** ACCEPTED (owner selected 30 days)

## ODR-25 — Dashboard snapshot consistency
- **Question:** Should dashboard metrics share one database snapshot?
- **Decision:** Yes. Return all dashboard metrics from one SQL statement so
  PostgreSQL evaluates them against one statement-level snapshot.
- **Status:** ACCEPTED (owner selected one consistent snapshot)
