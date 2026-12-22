/**
 * OpenAPI 3.1.0 operation metadata catalog and Swagger UI visual polish.
 * Enriches the generated OpenAPI document without modifying route business logic.
 */

export interface OperationMeta {
  tag: string;
  summary: string;
  description: string;
  deprecated?: boolean;
  errorCodes?: Array<'400' | '401' | '403' | '404' | '409' | '422' | '429'>;
}

export const ORDERED_TAGS = [
  { name: 'Authentication', description: 'Registration, login, logout, current profile, and session revocation.' },
  { name: 'Organizations', description: 'Organization creation, membership listing, and invitation acceptance.' },
  { name: 'Users & Memberships', description: 'Pending user approvals, member invitations, account unlock, role and branch access management.' },
  { name: 'Catalog', description: 'Products, categories, units of measure, warehouses, and branches.' },
  { name: 'Suppliers', description: 'Supplier master data and activation lifecycle.' },
  { name: 'Purchase Orders', description: 'Purchase order & requisition (PR) creation, approval workflow, and draft editing.' },
  { name: 'Goods Receipts', description: 'Receiving stock against approved POs (GRN) and damaged-goods quarantine claims.' },
  { name: 'Inventory', description: 'Branch-scoped inventory balances, stock movements, and stock reservations.' },
  { name: 'Stock Adjustments', description: 'Manual inventory adjustments with submit/approve/reject/post workflow and Separation of Duties.' },
  { name: 'Stock Transfers', description: 'Inter-warehouse transfer lifecycle (draft -> submitted -> approved -> dispatched -> received).' },
  { name: 'Stock Counts', description: 'Physical stocktaking, variance calculation, and reconciliation.' },
  { name: 'Reports', description: 'Dashboard KPIs, inventory valuation (WAC), movements, low stock, and aging.' },
  { name: 'Audit & Notifications', description: 'Organization audit trail, ledger reconciliation, and user notifications.' },
  { name: 'Health', description: 'Liveness, database readiness, and API service metadata.' },
] as const;

export const API_QUICK_START_DESCRIPTION = [
  'Multi-Branch Inventory & Procurement Management System REST API.',
  '',
  '### Quick Start',
  '- **Base URL (Local):** `http://localhost:3000` (via Web proxy: `http://localhost:5173/api/v1`)',
  '- **Authentication:** Call `POST /api/v1/auth/login` first. The server sets the HttpOnly `sf_session` cookie and returns a `csrfToken`.',
  '- **Required Headers:**',
  '  - `X-Active-Organization: <organization-uuid>` on all tenant-scoped requests.',
  '  - `X-CSRF-Token: <csrfToken>` on all mutating requests (`POST`, `PATCH`, `PUT`, `DELETE`).',
  '- **Idempotency:** Pass `Idempotency-Key` (max 200 chars) on stock-mutating transitions (`PO`, `GRN`, `Adjustments`, `Transfers`, `Stock Counts`) to safely retry without duplicate postings.',
  '- **Separation of Duties (SoD):** The creator of a Purchase Order or Stock Adjustment cannot approve/post their own document (`409 Conflict`).',
  '- **Canonical Routes:** Always use `/api/v1/*`. Legacy `/inventory/*` aliases are marked `deprecated` and kept only for backward compatibility.',
].join('\n');

const ERROR_DESCRIPTIONS: Record<string, string> = {
  '400': 'Bad Request — invalid parameter or date format',
  '401': 'Unauthorized — missing, expired, or revoked session',
  '403': 'Forbidden — missing RBAC permission, CSRF token, or out-of-scope branch/organization',
  '404': 'Not Found — resource does not exist in the active organization',
  '409': 'Conflict — invalid state transition, Separation of Duties violation, inactive entity, or idempotency key reuse',
  '422': 'Unprocessable Entity — request schema or domain validation failed',
  '429': 'Too Many Requests — rate limit exceeded',
};

const OPERATION_CATALOG: Record<string, OperationMeta> = {
  // Health
  'GET /health': { tag: 'Health', summary: 'Liveness probe', description: 'Public liveness check. No authentication required.' },
  'GET /health/ready': { tag: 'Health', summary: 'Database readiness probe', description: 'Verifies PostgreSQL connectivity. No authentication required.' },
  'GET /api/v1': { tag: 'Health', summary: 'API service info', description: 'Returns service name and API version. No authentication required.' },

  // Authentication
  'POST /api/v1/auth/register': { tag: 'Authentication', summary: 'Register pending user account', description: 'Public (rate-limited). Always returns `202 Accepted` to prevent email enumeration.', errorCodes: ['422', '429'] },
  'POST /api/v1/auth/login': { tag: 'Authentication', summary: 'Sign in and issue session cookie', description: 'Public (rate-limited + per-account/IP lockout). Sets HttpOnly `sf_session` cookie and returns `csrfToken`.', errorCodes: ['401', '403', '422', '429'] },
  'POST /api/v1/auth/logout': { tag: 'Authentication', summary: 'Revoke current session', description: 'Requires active session + `X-CSRF-Token`.', errorCodes: ['401', '403'] },
  'GET /api/v1/auth/me': { tag: 'Authentication', summary: 'Get current user profile and permissions', description: 'Requires active session. Returns active organizations with server-derived permissions and audit capability flags.', errorCodes: ['401'] },
  'GET /api/v1/auth/sessions': { tag: 'Authentication', summary: 'List active sessions for current user', description: 'Requires active session.', errorCodes: ['401'] },
  'DELETE /api/v1/auth/sessions/{id}': { tag: 'Authentication', summary: 'Revoke a specific session', description: 'Requires active session + `X-CSRF-Token`.', errorCodes: ['401', '403', '404'] },

  // Organizations
  'GET /api/v1/organizations': { tag: 'Organizations', summary: 'List user organizations and invitations', description: 'Requires active session. Returns organizations where the user has an active or invited membership.', errorCodes: ['401'] },
  'POST /api/v1/organizations': { tag: 'Organizations', summary: 'Create a new organization', description: 'Requires active session + `X-CSRF-Token`. Creates organization, default `MAIN` branch, and assigns creator as `owner`.', errorCodes: ['401', '403', '409', '422'] },
  'POST /api/v1/organizations/{id}/accept': { tag: 'Organizations', summary: 'Accept pending organization invitation', description: 'Requires active session + `X-CSRF-Token`. Activates an `invited` membership.', errorCodes: ['401', '403', '404'] },

  // Users & Memberships
  'GET /api/v1/users': { tag: 'Users & Memberships', summary: 'List pending/active users in organization', description: 'Required permission: `member.manage` (branch-scoped for non-owners).', errorCodes: ['401', '403'] },
  'POST /api/v1/users/{id}/approve': { tag: 'Users & Memberships', summary: 'Approve pending user registration', description: 'Required permission: `member.manage` + `X-CSRF-Token`. Non-owners assign within their own branch scope.', errorCodes: ['400', '401', '403', '404', '409'] },
  'POST /api/v1/users/{id}/reject': { tag: 'Users & Memberships', summary: 'Reject pending user registration', description: 'Required permission: `member.manage` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409'] },
  'POST /api/v1/users/{id}/unlock': { tag: 'Users & Memberships', summary: 'Unlock a locked user account', description: 'Required role: Organization `owner` (`member.manage` + org-wide) + `X-CSRF-Token`.', errorCodes: ['401', '403', '404'] },
  'GET /api/v1/users/members': { tag: 'Users & Memberships', summary: 'List organization memberships, roles, and branches', description: 'Required permission: `member.read` (branch-scoped for non-owners).', errorCodes: ['401', '403'] },
  'PATCH /api/v1/users/members/{membershipId}': { tag: 'Users & Memberships', summary: 'Update member role and branch access', description: 'Required permission: `role.manage` + `X-CSRF-Token`. Owner role changes require `owner`; last owner cannot be demoted.', errorCodes: ['400', '401', '403', '404', '409'] },
  'POST /api/v1/users/invite': { tag: 'Users & Memberships', summary: 'Invite an existing user to the organization', description: 'Required permission: `member.manage` + `X-CSRF-Token`. Creates an `invited` membership with assigned role and branches.', errorCodes: ['400', '401', '403', '404', '409'] },

  // Catalog
  'GET /api/v1/products': { tag: 'Catalog', summary: 'List products', description: 'Required permission: `product.read`.', errorCodes: ['401', '403'] },
  'POST /api/v1/products': { tag: 'Catalog', summary: 'Create product', description: 'Required permission: `product.create` + `X-CSRF-Token`.', errorCodes: ['401', '403', '409', '422'] },
  'GET /api/v1/products/{id}': { tag: 'Catalog', summary: 'Get product by ID', description: 'Required permission: `product.read`.', errorCodes: ['401', '403', '404'] },
  'PATCH /api/v1/products/{id}': { tag: 'Catalog', summary: 'Update product', description: 'Required permission: `product.update` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '422'] },
  'DELETE /api/v1/products/{id}': { tag: 'Catalog', summary: 'Deactivate product', description: 'Required permission: `product.delete` + `X-CSRF-Token`. Blocked while stock > 0 or transfers are in transit.', errorCodes: ['401', '403', '404', '409'] },
  'GET /api/v1/warehouses': { tag: 'Catalog', summary: 'List warehouses', description: 'Required permission: `warehouse.read` (branch-scoped).', errorCodes: ['401', '403'] },
  'POST /api/v1/warehouses': { tag: 'Catalog', summary: 'Create warehouse', description: 'Required permission: `warehouse.manage` + `X-CSRF-Token`.', errorCodes: ['401', '403', '409', '422'] },
  'DELETE /api/v1/warehouses/{id}': { tag: 'Catalog', summary: 'Deactivate warehouse', description: 'Required permission: `warehouse.manage` + `X-CSRF-Token`. Blocked while stock > 0 or transfers are in transit.', errorCodes: ['401', '403', '404', '409'] },
  'GET /api/v1/warehouses/{id}/locations': { tag: 'Catalog', summary: 'List warehouse bin/shelf locations', description: 'Required permission: `warehouse.read` (branch-scoped).', errorCodes: ['401', '403', '404'] },
  'POST /api/v1/warehouses/{id}/locations': { tag: 'Catalog', summary: 'Create warehouse bin/shelf location', description: 'Required permission: `warehouse.manage` + `X-CSRF-Token` (branch-scoped).', errorCodes: ['401', '403', '404', '409', '422'] },
  'DELETE /api/v1/warehouses/{id}/locations/{locationId}': { tag: 'Catalog', summary: 'Delete warehouse bin/shelf location', description: 'Required permission: `warehouse.manage` + `X-CSRF-Token` (branch-scoped).', errorCodes: ['401', '403', '404'] },
  'GET /api/v1/units': { tag: 'Catalog', summary: 'List product units of measure', description: 'Required permission: `product.read`.', errorCodes: ['401', '403'] },
  'POST /api/v1/units': { tag: 'Catalog', summary: 'Create product unit of measure', description: 'Required permission: `product.create` + `X-CSRF-Token`.', errorCodes: ['401', '403', '409', '422'] },
  'PATCH /api/v1/units/{id}': { tag: 'Catalog', summary: 'Update product unit of measure', description: 'Required permission: `product.update` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'GET /api/v1/categories': { tag: 'Catalog', summary: 'List product categories', description: 'Required permission: `product.read`.', errorCodes: ['401', '403'] },
  'POST /api/v1/categories': { tag: 'Catalog', summary: 'Create product category', description: 'Required permission: `product.create` + `X-CSRF-Token`.', errorCodes: ['401', '403', '409', '422'] },
  'PATCH /api/v1/categories/{id}': { tag: 'Catalog', summary: 'Update product category', description: 'Required permission: `product.update` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'GET /api/v1/branches': { tag: 'Catalog', summary: 'List organization branches', description: 'Required permission: `warehouse.read` (branch-scoped).', errorCodes: ['401', '403'] },
  'POST /api/v1/branches': { tag: 'Catalog', summary: 'Create organization branch', description: 'Required permission: `branch.manage` + `X-CSRF-Token`.', errorCodes: ['401', '403', '409', '422'] },
  'PATCH /api/v1/branches/{id}': { tag: 'Catalog', summary: 'Update organization branch', description: 'Required permission: `branch.manage` + `X-CSRF-Token` (branch-scoped).', errorCodes: ['401', '403', '404', '409', '422'] },

  // Suppliers
  'GET /api/v1/suppliers': { tag: 'Suppliers', summary: 'List suppliers', description: 'Required permission: `supplier.read`.', errorCodes: ['401', '403'] },
  'POST /api/v1/suppliers': { tag: 'Suppliers', summary: 'Create supplier', description: 'Required permission: `supplier.manage` + `X-CSRF-Token`.', errorCodes: ['401', '403', '409', '422'] },
  'GET /api/v1/suppliers/{id}': { tag: 'Suppliers', summary: 'Get supplier by ID', description: 'Required permission: `supplier.read`.', errorCodes: ['401', '403', '404'] },
  'PATCH /api/v1/suppliers/{id}': { tag: 'Suppliers', summary: 'Update or deactivate supplier', description: 'Required permission: `supplier.manage` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '422'] },

  // Purchase Orders
  'POST /api/v1/purchase-orders': { tag: 'Purchase Orders', summary: 'Create draft purchase order', description: 'Required permission: `purchase.create` + `X-CSRF-Token`. Accepts 1–100 items.', errorCodes: ['401', '403', '404', '409', '422'] },
  'GET /api/v1/purchase-orders': { tag: 'Purchase Orders', summary: 'List purchase orders', description: 'Required permission: `purchase.read` (branch-scoped).', errorCodes: ['401', '403'] },
  'GET /api/v1/purchase-orders/{id}': { tag: 'Purchase Orders', summary: 'Get purchase order details', description: 'Required permission: `purchase.read` (branch-scoped).', errorCodes: ['401', '403', '404'] },
  'PATCH /api/v1/purchase-orders/{id}': { tag: 'Purchase Orders', summary: 'Update draft purchase order', description: 'Required permission: `purchase.update` + `X-CSRF-Token`. Allowed only while status is `draft`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'POST /api/v1/purchase-orders/{id}/submit': { tag: 'Purchase Orders', summary: 'Submit draft PO for approval', description: 'Required permission: `purchase.create` (creator only) + `X-CSRF-Token`. Supports `Idempotency-Key`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'POST /api/v1/purchase-orders/{id}/approve': { tag: 'Purchase Orders', summary: 'Approve submitted PO', description: 'Required permission: `purchase.approve` + `X-CSRF-Token`. Enforces SoD (creator cannot approve). Supports `Idempotency-Key`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'POST /api/v1/purchase-orders/{id}/reject': { tag: 'Purchase Orders', summary: 'Reject submitted PO with reason', description: 'Required permission: `purchase.approve` + `X-CSRF-Token`. Supports `Idempotency-Key`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'POST /api/v1/purchase-orders/{id}/cancel': { tag: 'Purchase Orders', summary: 'Cancel draft or approved PO', description: 'Required permission: `purchase.update` + `X-CSRF-Token`. Blocked if already received. Supports `Idempotency-Key`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'GET /api/v1/purchase-requisitions': { tag: 'Purchase Orders', summary: 'List purchase requisitions (PR)', description: 'Required permission: `purchase.read` (branch-scoped).', errorCodes: ['401', '403'] },
  'POST /api/v1/purchase-requisitions': { tag: 'Purchase Orders', summary: 'Create draft purchase requisition', description: 'Required permission: `purchase.create` + `X-CSRF-Token`.', errorCodes: ['401', '403', '422'] },
  'GET /api/v1/purchase-requisitions/{id}': { tag: 'Purchase Orders', summary: 'Get purchase requisition details', description: 'Required permission: `purchase.read` (branch-scoped).', errorCodes: ['401', '403', '404'] },
  'POST /api/v1/purchase-requisitions/{id}/submit': { tag: 'Purchase Orders', summary: 'Submit draft PR for approval', description: 'Required permission: `purchase.create` (creator only) + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409'] },
  'POST /api/v1/purchase-requisitions/{id}/approve': { tag: 'Purchase Orders', summary: 'Approve submitted PR', description: 'Required permission: `purchase.approve` + `X-CSRF-Token`. Enforces SoD.', errorCodes: ['401', '403', '404', '409'] },
  'POST /api/v1/purchase-requisitions/{id}/reject': { tag: 'Purchase Orders', summary: 'Reject submitted PR', description: 'Required permission: `purchase.approve` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409'] },
  'POST /api/v1/purchase-requisitions/{id}/convert-to-po': { tag: 'Purchase Orders', summary: 'Convert approved PR into Draft PO', description: 'Required permission: `purchase.create` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409', '422'] },

  // Goods Receipts & Quarantine
  'GET /api/v1/goods-receipts': { tag: 'Goods Receipts', summary: 'List goods receipts (GRN)', description: 'Required permission: `receiving.read` (branch-scoped).', errorCodes: ['401', '403'] },
  'POST /api/v1/goods-receipts': { tag: 'Goods Receipts', summary: 'Record goods receipt against approved PO', description: 'Required permission: `receiving.create` + `X-CSRF-Token`. Supports multi-line items and damaged quantities.', errorCodes: ['401', '403', '404', '409', '422'] },
  'GET /api/v1/goods-receipts/{id}': { tag: 'Goods Receipts', summary: 'Get goods receipt details', description: 'Required permission: `receiving.read` (branch-scoped).', errorCodes: ['401', '403', '404'] },
  'POST /api/v1/goods-receipts/{id}/post': { tag: 'Goods Receipts', summary: 'Post goods receipt to stock ledger', description: 'Required permission: `receiving.post` + `X-CSRF-Token`. Enforces over-receipt limit and logs damaged items to quarantine. Supports `Idempotency-Key`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'POST /api/v1/goods-receipts/{id}/cancel': { tag: 'Goods Receipts', summary: 'Cancel recorded goods receipt', description: 'Required permission: `receiving.create` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409'] },
  'GET /api/v1/quarantine': { tag: 'Goods Receipts', summary: 'List damaged-goods quarantine records', description: 'Required permission: `receiving.read` (branch-scoped).', errorCodes: ['401', '403'] },
  'POST /api/v1/quarantine/{id}/resolve': { tag: 'Goods Receipts', summary: 'Resolve quarantine record (claim, return, write-off)', description: 'Required permission: `receiving.post` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409'] },

  // Inventory
  'GET /api/v1/inventory/balances': { tag: 'Inventory', summary: 'List branch-scoped inventory balances', description: 'Required permission: `inventory.read` (branch-scoped).', errorCodes: ['401', '403'] },
  'GET /api/v1/inventory/movements': { tag: 'Inventory', summary: 'List branch-scoped stock movements', description: 'Required permission: `inventory.read` (branch-scoped).', errorCodes: ['400', '401', '403'] },
  'GET /api/v1/inventory/reservations': { tag: 'Inventory', summary: 'List stock reservations', description: 'Required permission: `inventory.read` (branch-scoped).', errorCodes: ['401', '403'] },
  'POST /api/v1/inventory/reservations': { tag: 'Inventory', summary: 'Reserve available unreserved stock', description: 'Required permission: `inventory.adjust.create` + `X-CSRF-Token`.', errorCodes: ['401', '403', '409', '422'] },
  'POST /api/v1/inventory/reservations/{id}/release': { tag: 'Inventory', summary: 'Release active stock reservation', description: 'Required permission: `inventory.adjust.create` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409'] },

  // Stock Adjustments (Canonical)
  'POST /api/v1/adjustments': { tag: 'Stock Adjustments', summary: 'Create draft stock adjustment', description: 'Required permission: `inventory.adjust.create` + `X-CSRF-Token`. Accepts 1–100 items.', errorCodes: ['401', '403', '404', '409', '422'] },
  'GET /api/v1/adjustments': { tag: 'Stock Adjustments', summary: 'List stock adjustments', description: 'Required permission: `inventory.read` (branch-scoped).', errorCodes: ['401', '403'] },
  'GET /api/v1/adjustments/{id}': { tag: 'Stock Adjustments', summary: 'Get stock adjustment details', description: 'Required permission: `inventory.read` (branch-scoped).', errorCodes: ['401', '403', '404'] },
  'POST /api/v1/adjustments/{id}/submit': { tag: 'Stock Adjustments', summary: 'Submit draft stock adjustment for approval', description: 'Required permission: `inventory.adjust.create` (creator only) + `X-CSRF-Token`.', errorCodes: ['400', '401', '403', '404'] },
  'POST /api/v1/adjustments/{id}/approve': { tag: 'Stock Adjustments', summary: 'Approve submitted stock adjustment', description: 'Required permission: `inventory.adjust.approve` + `X-CSRF-Token`. Enforces SoD (creator != approver).', errorCodes: ['400', '401', '403', '404'] },
  'POST /api/v1/adjustments/{id}/reject': { tag: 'Stock Adjustments', summary: 'Reject submitted stock adjustment with reason', description: 'Required permission: `inventory.adjust.approve` + `X-CSRF-Token`.', errorCodes: ['400', '401', '403', '404', '422'] },
  'POST /api/v1/adjustments/{id}/cancel': { tag: 'Stock Adjustments', summary: 'Cancel draft or submitted stock adjustment', description: 'Required permission: `inventory.adjust.create` + `X-CSRF-Token`.', errorCodes: ['400', '401', '403', '404'] },
  'POST /api/v1/adjustments/{id}/post': { tag: 'Stock Adjustments', summary: 'Post stock adjustment to ledger', description: 'Required permission: `inventory.adjust.post` + `X-CSRF-Token`. Enforces SoD (creator != poster). Supports `Idempotency-Key`.', errorCodes: ['401', '403', '404', '409', '422'] },

  // Stock Transfers (Canonical)
  'POST /api/v1/transfers': { tag: 'Stock Transfers', summary: 'Create draft stock transfer', description: 'Required permission: `transfer.create` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'GET /api/v1/transfers': { tag: 'Stock Transfers', summary: 'List stock transfers', description: 'Required permission: `transfer.read` (branch-scoped).', errorCodes: ['401', '403'] },
  'GET /api/v1/transfers/{id}': { tag: 'Stock Transfers', summary: 'Get stock transfer details', description: 'Required permission: `transfer.read` (branch-scoped).', errorCodes: ['401', '403', '404'] },
  'POST /api/v1/transfers/{id}/submit': { tag: 'Stock Transfers', summary: 'Submit draft stock transfer for approval', description: 'Required permission: `transfer.create` (creator only) + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409'] },
  'POST /api/v1/transfers/{id}/approve': { tag: 'Stock Transfers', summary: 'Approve submitted stock transfer', description: 'Required permission: `transfer.approve` + `X-CSRF-Token`. Enforces SoD (creator != approver).', errorCodes: ['401', '403', '404', '409'] },
  'POST /api/v1/transfers/{id}/reject': { tag: 'Stock Transfers', summary: 'Reject submitted stock transfer with reason', description: 'Required permission: `transfer.approve` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'POST /api/v1/transfers/{id}/dispatch': { tag: 'Stock Transfers', summary: 'Dispatch draft stock transfer', description: 'Required permission: `transfer.dispatch` + `X-CSRF-Token`. Deducts source stock. Supports `Idempotency-Key`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'POST /api/v1/transfers/{id}/receive': { tag: 'Stock Transfers', summary: 'Receive dispatched stock transfer', description: 'Required permission: `transfer.receive` + `X-CSRF-Token`. Credits destination stock with source WAC. Supports `Idempotency-Key`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'POST /api/v1/transfers/{id}/cancel': { tag: 'Stock Transfers', summary: 'Cancel draft stock transfer', description: 'Required permission: `transfer.create` + `X-CSRF-Token`. Supports `Idempotency-Key`.', errorCodes: ['401', '403', '404', '409'] },

  // Stock Counts
  'GET /api/v1/stock-counts': { tag: 'Stock Counts', summary: 'List stock counts', description: 'Required permission: `count.read` (branch-scoped).', errorCodes: ['401', '403'] },
  'GET /api/v1/stock-counts/schedules': { tag: 'Stock Counts', summary: 'List cycle count schedules', description: 'Required permission: `count.read` (branch-scoped).', errorCodes: ['401', '403'] },
  'POST /api/v1/stock-counts/schedules': { tag: 'Stock Counts', summary: 'Create cycle count schedule', description: 'Required permission: `count.create` + `X-CSRF-Token`.', errorCodes: ['401', '403', '422'] },
  'POST /api/v1/stock-counts/schedules/{id}/run': { tag: 'Stock Counts', summary: 'Run scheduled cycle count now', description: 'Required permission: `count.create` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404'] },
  'POST /api/v1/stock-counts': { tag: 'Stock Counts', summary: 'Create draft stock count', description: 'Required permission: `count.create` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'GET /api/v1/stock-counts/{id}': { tag: 'Stock Counts', summary: 'Get stock count details', description: 'Required permission: `count.read` (branch-scoped).', errorCodes: ['401', '403', '404'] },
  'POST /api/v1/stock-counts/{id}/items': { tag: 'Stock Counts', summary: 'Record counted quantities', description: 'Required permission: `count.update` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409', '422'] },
  'POST /api/v1/stock-counts/{id}/submit': { tag: 'Stock Counts', summary: 'Submit stock count for reconciliation', description: 'Required permission: `count.update` + `X-CSRF-Token`. Supports `Idempotency-Key`.', errorCodes: ['401', '403', '404', '409'] },
  'POST /api/v1/stock-counts/{id}/reconcile': { tag: 'Stock Counts', summary: 'Reconcile submitted stock count', description: 'Required permission: `count.reconcile` + `X-CSRF-Token`. Creates draft adjustment for variances. Supports `Idempotency-Key`.', errorCodes: ['401', '403', '404', '409'] },
  'POST /api/v1/stock-counts/{id}/cancel': { tag: 'Stock Counts', summary: 'Cancel stock count', description: 'Required permission: `count.update` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404', '409'] },

  // Reports
  'GET /api/v1/reports/dashboard': { tag: 'Reports', summary: 'Dashboard KPI summary', description: 'Required permission: `report.read` (branch-scoped). Supports `?format=csv`.', errorCodes: ['401', '403'] },
  'GET /api/v1/reports/inventory-valuation': { tag: 'Reports', summary: 'Inventory valuation report (WAC)', description: 'Required permission: `report.read` (branch-scoped). Supports `?format=csv`.', errorCodes: ['401', '403'] },
  'GET /api/v1/reports/stock-movements': { tag: 'Reports', summary: 'Stock movement ledger report', description: 'Required permission: `report.read` (branch-scoped). Supports `?format=csv`.', errorCodes: ['400', '401', '403'] },
  'GET /api/v1/reports/purchase-summary': { tag: 'Reports', summary: 'Purchase summary by supplier', description: 'Required permission: `report.read` (branch-scoped). Supports `?format=csv`.', errorCodes: ['400', '401', '403'] },
  'GET /api/v1/reports/stock-aging': { tag: 'Reports', summary: 'Stock aging buckets report', description: 'Required permission: `report.read` (branch-scoped). Supports `?format=csv`.', errorCodes: ['401', '403'] },
  'GET /api/v1/reports/low-stock': { tag: 'Reports', summary: 'Low stock alert report', description: 'Required permission: `report.read` (branch-scoped). Supports `?format=csv`.', errorCodes: ['401', '403'] },

  // Audit & Notifications
  'GET /api/v1/audit-logs': { tag: 'Audit & Notifications', summary: 'List organization audit logs', description: 'Required permission: `audit.read` + org-wide access (`owner` role or access to all organization branches).', errorCodes: ['400', '401', '403'] },
  'POST /api/v1/audit/reconcile': { tag: 'Audit & Notifications', summary: 'Verify stock balances against ledger movements', description: 'Required permission: `audit.read` + `X-CSRF-Token` (branch-scoped).', errorCodes: ['401', '403'] },
  'GET /api/v1/notifications': { tag: 'Audit & Notifications', summary: 'List user notifications', description: 'Required permission: `inventory.read`.', errorCodes: ['401', '403'] },
  'POST /api/v1/notifications/{id}/read': { tag: 'Audit & Notifications', summary: 'Mark notification as read', description: 'Required permission: `inventory.read` + `X-CSRF-Token`.', errorCodes: ['401', '403', '404'] },
};

function normalizePath(p: string): string {
  return p.length > 1 ? p.replace(/\/$/, '') : p;
}

/** Enriches the OpenAPI spec in-place so every operation has a canonical tag, summary, description, and error responses. */
export function enrichOpenApiSpec(spec: Record<string, unknown>): Record<string, unknown> {
  const paths = spec.paths as Record<string, Record<string, Record<string, unknown>>> | undefined;
  if (!paths) return spec;

  for (const [rawPath, methods] of Object.entries(paths)) {
    const normPath = normalizePath(rawPath);
    const isLegacyInventory = normPath.startsWith('/inventory/adjustments') || normPath.startsWith('/inventory/transfers');
    const canonicalPath = isLegacyInventory ? normPath.replace(/^\/inventory\//, '/api/v1/') : normPath;

    for (const [method, operation] of Object.entries(methods)) {
      if (!operation || typeof operation !== 'object') continue;
      const key = `${method.toUpperCase()} ${canonicalPath}`;
      const meta = OPERATION_CATALOG[key];

      if (meta) {
        operation.tags = [meta.tag];
        operation.summary = isLegacyInventory ? `[Deprecated] ${meta.summary}` : meta.summary;
        operation.description = isLegacyInventory
          ? `**Deprecated:** Use \`${method.toUpperCase()} ${canonicalPath}\` instead.\n\n${meta.description}`
          : meta.description;
        if (isLegacyInventory) {
          operation.deprecated = true;
        }
        const responses = (operation.responses ?? {}) as Record<string, unknown>;
        for (const code of meta.errorCodes ?? []) {
          if (!responses[code]) {
            responses[code] = {
              description: ERROR_DESCRIPTIONS[code] ?? 'Error response',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            };
          }
        }
        operation.responses = responses;
      }
    }
  }
  return spec;
}

/** WCAG AA contrast and vertical rhythm overrides for Swagger UI at /api/docs. */
export const SWAGGER_UI_CUSTOM_CSS = `
<style>
  .swagger-ui .opblock-tag-section { margin-bottom: 14px; }
  .swagger-ui .opblock-tag { padding: 12px 10px; gap: 12px; }
  .swagger-ui .opblock-tag small { font-size: 13px; opacity: 0.92; }
  .swagger-ui .opblock { margin-bottom: 10px; border-radius: 6px; }
  .swagger-ui .filter-container { margin: 16px 0 8px; }
  .swagger-ui .filter-container .operation-filter-input { border-radius: 6px; padding: 8px 12px; }
  @media (prefers-color-scheme: dark) {
    body { background: #0f172a; color: #f1f5f9; }
    .swagger-ui,
    .swagger-ui .info .title,
    .swagger-ui .info p,
    .swagger-ui .info li,
    .swagger-ui .opblock-tag,
    .swagger-ui .opblock-summary-path,
    .swagger-ui .opblock-summary-description,
    .swagger-ui .opblock-description-wrapper p,
    .swagger-ui table thead tr th,
    .swagger-ui table tbody tr td,
    .swagger-ui .parameter__name,
    .swagger-ui .response-col_status,
    .swagger-ui .response-col_description {
      color: #f1f5f9 !important;
    }
    .swagger-ui .opblock-tag small,
    .swagger-ui .parameter__type,
    .swagger-ui .markdown code {
      color: #cbd5e1 !important;
    }
    .swagger-ui .scheme-container,
    .swagger-ui .opblock-tag {
      background: #1e293b !important;
      border-color: #334155 !important;
    }
    .swagger-ui .filter-container .operation-filter-input {
      background: #1e293b !important;
      color: #f8fafc !important;
      border-color: #475569 !important;
    }
  }
</style>`;
