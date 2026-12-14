# STOCKFLOW — System Architecture

**Status:** v1.0.0 — Implemented (Baseline Spec)

---

## 1. Architectural Style

**Modular monolith** — one deployable API application with strict internal
module boundaries. Chosen over microservices because the hard problems of this
system are transactions, stock consistency and tenant isolation, all of which
are simpler and safer inside a single process and database.

---

## 2. High-Level View

```
┌────────────────────────────┐        ┌─────────────────────────────┐
│  Web (React + Vite)        │        │  Operator / Auditor         │
│  TanStack Query, Zustand,  │        └──────────────┬──────────────┘
│  React Router, Tailwind   │                       │ HTTPS
└─────────────┬──────────────┘                       │
              │ REST /api/v1 (JSON, cookie session)   │
              ▼                                       ▼
┌──────────────────────────────────────────────────────────────┐
│                     Elysia API Server (Bun)                   │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ Cross-cutting plugins: auth · context · rbac · errors   │  │
│  │ idempotency · audit · validation (TypeBox)               │  │
│  └────────────────────────────────────────────────────────┘  │
│  Modules: auth · orgs · members · products · warehouses ·     │
│           inventory · procurement · receiving · transfers ·  │
│           stocktaking · reports · audit                        │
│   │            │            │                                  │
│   ▼            ▼            ▼                                  │
│ Application   Domain      Infrastructure (Drizzle repos)      │
│ (use cases,   (rules,                                                │
│  tx orchest.) entities)                                       │
└───────────────────────────┬──────────────────────────────────┘
                            │ SQL (transaction, FOR UPDATE)
                            ▼
                 ┌────────────────────┐
                 │ PostgreSQL 17      │
                 │ + audit_logs       │
                 └────────────────────┘
```

Optional (V2): Redis cache, object storage for images, outbox worker.

---

## 3. Backend Layers

| Layer          | Responsibility                                    | Depends on        |
| -------------- | ------------------------------------------------- | ----------------- |
| API            | HTTP, schema validation (TypeBox), auth guard, response mapping | Elysia, Application |
| Application    | Use cases, transaction boundaries, idempotency, orchestration | Domain, Infrastructure |
| Domain         | Entities, state machines, policies, domain errors | nothing framework-specific |
| Infrastructure | Drizzle repositories, DB, external services       | Domain interfaces |

Rules:

1. Controllers contain **no** business logic.
2. Domain contains **no** Elysia/Drizzle imports.
3. Only the Application layer opens DB transactions.
4. Validation runs at the API boundary (shape/type) **and** in the domain
   (invariants such as state transitions, quantity > 0).
5. Repositories never decide transaction boundaries.

---

## 4. Request Flow (example: post goods receipt)

```
POST /api/v1/goods-receipts/:id/post   (Idempotency-Key: k)
  │
  ├─ plugin: session → user
  ├─ plugin: tenant context (membership → organizationId, roles, branches)
  ├─ plugin: rbac → require receiving.post
  ├─ plugin: idempotency → if key exists+completed → return cached response
  │
  ├─ controller: parse id, call use case
  │
  ├─ PostGoodsReceiptUseCase
  │    ├─ domain: GRN must be status=recorded; PO must be approved
  │    ├─ db.transaction:
  │    │    ├─ lock GRN row (FOR UPDATE) + check status again
  │    │    ├─ for each item: upsert stock_balances (FOR UPDATE)
  │    │    │    ├─ check over-receive (received+damaged ≤ ordered)
  │    │    │    ├─ insert stock_movements (+qty, ref=GRN)
  │    │    │    └─ update balance
  │    │    ├─ update GRN status=posted, PO received qty/status
  │    │    └─ insert audit_log
  │    └─ return result → idempotency cache set
  │
  └─ response: 200 { success, data }
```

---

## 5. Module Ownership (data + code)

| Module        | Owns (tables)                                             |
| ------------- | --------------------------------------------------------- |
| auth          | sessions                                                  |
| orgs/members  | organizations, branches, memberships, roles, permissions, membership_roles, user_branch_access |
| products      | products, categories, units                               |
| warehouses    | warehouses, warehouse_locations                          |
| inventory     | stock_balances, stock_movements, adjustments (docs)       |
| procurement   | suppliers, purchase_orders (+items)                      |
| receiving     | goods_receipts (+items)                                   |
| transfers     | stock_transfers (+items, events)                          |
| stocktaking   | stock_counts (+items)                                     |
| audit         | audit_logs, notifications, idempotency_keys              |

Cross-module access goes through the owning module's application service —
never another module's tables directly.

---

## 6. Key Mechanisms

### 6.1 Multi-tenancy

- Shared database, shared schema; every tenant-owned table carries
  `organization_id`.
- `organization_id` is **always** derived server-side from the authenticated
  membership (active-organization context), never from the request body.
- Composite FKs (see 04-DATABASE.md) guarantee referenced rows belong to the
  same tenant.
- Every repository query is organization-scoped by convention + integration
  tests (see 09-TESTING.md).

### 6.2 Concurrency control

- Write transactions use `SELECT … FOR UPDATE` on `stock_balances` rows
  (insert-on-conflict path locks the row too).
- `CHECK (quantity >= 0)` as the final backstop.
- Document status transitions are guarded by row locks + state checks to
  prevent double-dispatch/double-post.
- Idempotency keys stored with request hash; replays return the original
  response and never re-apply effects.

### 6.3 Session auth

- Argon2id password hashes; opaque session tokens in HttpOnly cookies.
- Session rotation on privilege change; revocable; rate-limited login.

### 6.4 Error model

| Layer   | Example                    | HTTP result                 |
| ------- | -------------------------- | --------------------------- |
| API     | invalid payload            | 422 VALIDATION_ERROR        |
| Domain  | INSUFFICIENT_STOCK         | 409 with code               |
| Domain  | INVALID_STATE_TRANSITION   | 409                         |
| Tenant  | cross-tenant access        | 404 (no leak) or 403        |
| System  | DB down                    | 500 INTERNAL_ERROR           |

Error envelope: `{ "success": false, "error": { "code", "message" } }`.

### 6.5 Audit

Application layer emits an audit record inside the same transaction as the
mutation (actor, action, entity, diff summary, request id). No fire-and-forget
in V1.

---

## 7. Frontend Architecture

- Feature-based folders mirroring backend modules.
- TanStack Query for server state; Zustand only for UI state (sidebar, locale,
  active organization).
- Permission-aware UI: navigation/actions filtered by permissions from
  `/auth/me` — cosmetic only; server enforces.
- React Router; layouts: auth layout, app layout (sidebar + topbar).
- Tailwind CSS; i18n via simple dictionary modules (th/en) — start with a
  lightweight approach, adopt i18next only if needed.

---

## 8. Technology Decisions (summary — details in ODRs)

| Concern        | Choice                      | Rationale                      |
| -------------- | --------------------------- | ------------------------------ |
| Runtime        | Bun                          | Fast TS runtime, test runner   |
| HTTP framework | Elysia                       | Typed, TypeBox validation, OpenAPI |
| ORM            | Drizzle                      | SQL-oriented, explicit transactions, migrations |
| Database       | PostgreSQL 17                | Transactions, constraints, RLS-ready |
| Auth           | Session cookie               | Revocable, simple for web apps |
| Client state   | TanStack Query + Zustand     | Server vs UI state split        |
| Monorepo       | Bun workspaces + packages/contracts | Shared API types        |
| CI             | GitHub Actions (typecheck, lint, test, build) | Repeatable gates |

---

## 9. Deployment Topology

`docker compose`: `api` (Bun), `web` (static build served by nginx or api),
`postgres`. Volumes for pg data; migrations run as an entrypoint job or
one-off command; `.env` for secrets; health endpoints `/health/live` and
`/health/ready` (checks DB).
