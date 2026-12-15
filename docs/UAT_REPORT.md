# User Acceptance Testing (UAT) Report

**System:** StockFlow — Multi-Branch Inventory & Procurement Management System  
**Version:** `v1.0.0`  
**Roles Covered:** `Owner / Admin`, `Manager`, `Staff`, `Auditor`

---

## 1. End-to-End Business Workflow Matrix

| # | Workflow | Actor Role(s) | Expected Result | Actual Result | Verification Evidence |
|---|---|---|---|---|---|
| 1 | **Create Supplier & Product** | Admin / Manager | Active supplier and product created under active org; duplicate SKU rejected (`409`); foreign-org IDs masked (`404`). | **PASS** | `apps/api/tests/integration/catalog-http.test.ts`, `supplier-http.test.ts` |
| 2 | **Create & Submit Purchase Order** | Manager / Staff | PO starts in `draft`, transitions to `submitted`; branch-scoped user restricted to assigned branches (`403` on other branches). | **PASS** | `tests/e2e/multi-role-procurement-journey.spec.ts`, `purchase-order-http.test.ts` |
| 3 | **Approve Purchase Order (SoD)** | Owner / Manager (distinct from creator) | Self-approval blocked (`409 SELF_APPROVAL_BLOCKED`); second authorized approver transitions PO to `approved`. | **PASS** | `apps/api/tests/integration/purchase-order-lifecycle.test.ts`, `multi-role-procurement-journey.spec.ts` |
| 4 | **Goods Receipt (Partial & Damaged Goods)** | Staff (record) → Manager (post) | Partial receipt updates PO to `partially_received`; over-receipt blocked (`409`); **only good/sellable quantity** enters `stock_balances` while damaged units are excluded from sellable stock. | **PASS** | `apps/api/tests/integration/goods-receipt-http.test.ts`, `goods-receipt-concurrency.test.ts` |
| 5 | **Inter-Branch Stock Transfer** | Manager / Staff | Transfer deducts source warehouse on `dispatch` and credits destination on `receive`; total stock conserved (`source + dest = initial`); concurrent dispatch/receive allow exactly 1 winner. | **PASS** | `tests/e2e/multi-role-procurement-journey.spec.ts`, `data-integrity-invariants.test.ts`, `transfer-http.test.ts` |
| 6 | **Stock Adjustment (Separation of Duties)** | Staff (create) → Manager (post) | Creator cannot self-post (`403/409`); second authorized user posts adjustment and appends immutable `stock_movements` row. | **PASS** | `apps/api/tests/integration/adjustment-http.test.ts` |
| 7 | **Stock Count & Variance Reconciliation** | Staff (count) → Manager (reconcile) | Variance computed against balance; reconciliation generates draft adjustment; posting brings balance in line with `0` ledger drift. | **PASS** | `apps/api/tests/integration/stock-count-http.test.ts` |
| 8 | **Stock Ledger, Reports & Audit Trail** | Auditor / Owner | Auditor has read-only access to reports & stock views (`403` on mutations); Owner views org-scoped `/audit-logs`; CSV exports neutralize formula injection (`=`, `+`, `-`, `@`, control chars). | **PASS** | `tests/e2e/business-lifecycle.spec.ts`, `reports-http.test.ts`, `security-remediation-runtime.test.ts` |

---

## 2. Negative & Security Acceptance Scenarios

| Scenario | Actor | Expected Result | Actual Result | Evidence |
|---|---|---|---|---|
| Cross-Branch PO Creation (Branch B → Branch A) | Branch-B Staff | Blocked with `403 Forbidden` | **PASS** | `tests/e2e/multi-role-procurement-journey.spec.ts` |
| Forged `X-Active-Organization` Header | Authenticated Owner | Blocked with `403 Forbidden` | **PASS** | `tests/e2e/business-lifecycle.spec.ts`, `rbac-http.test.ts` |
| Missing `X-CSRF-Token` on `POST` | Authenticated Owner | Blocked with `403 Forbidden` | **PASS** | `tests/e2e/business-lifecycle.spec.ts`, `auth-routes.test.ts` |
| Pending User Registration & Admin Approval | New User + Admin | Pending login blocked (`403`); Org A admin cannot see/approve Org B pending user; approved user logs in cleanly. | **PASS** | `tests/e2e/account-approval.spec.ts`, `security-remediation-runtime.test.ts` |
| Post-Logout Session Revocation & Cache Clear | Authenticated Owner | Protected routes redirect to `/login`; `/api/v1/auth/me` and `/api/v1/audit-logs` return `401`. | **PASS** | `tests/e2e/business-lifecycle.spec.ts`, `workflows-and-security.spec.ts` |
