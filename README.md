# STOCKFLOW — Multi-Branch Inventory & Procurement Management System

**Release: `v1.0.0`** — *Source of Truth for current implementation status & verification counts.*

Full-stack multi-tenant (multi-organization, multi-branch) inventory and procurement platform with a strict append-only stock ledger, row-locked concurrency control, RBAC + branch-scope isolation, account approval workflow with email notifications, audit trail, Light/Dark enterprise UI, Print/PDF document sheets, and CSV exports.

## Key Features

- **Multi-Tenant & Multi-Branch RBAC:** 5 system roles (`owner`, `admin`, `manager`, `staff`, `auditor`), organization creation & switching, member invitation (`POST /api/v1/users/invite` + `/organizations/:id/accept`), branch-level access control across queries, transitions, reports, and ledger reconciliation.
- **Account Approval & Security:** Registration starts in `pending` status with real-time password complexity enforcement (frontend + backend), Admin approval UI (`/settings/users`), automated approval email via Resend (`RESEND_API_KEY`), Argon2id hashing, CSRF protection, session management (`/settings/sessions`), failed-login/lockout audit logging, and append-only database immutability triggers.
- **Master Data Management:** Full CRUD + soft-delete protection for Products, Categories, Units, Branches, Warehouses, and Suppliers with CSV export (UTF-8 BOM + formula injection neutralization).
- **Procurement & Warehouse Workflows:**
  - **Purchase Orders (PO):** `draft` (editable) `→ submitted → approved → partially_received → fully_received / cancelled`
  - **Goods Receipts (GRN):** `recorded → posted / cancelled` with idempotency keys & over-receiving guards
  - **Stock Transfers:** `draft → submitted → approved / rejected → dispatched → received / cancelled`; source-branch access is required to create/dispatch, and destination-branch access is required to receive
  - **Stock Adjustments:** `draft → submitted → approved / rejected → posted / cancelled` with Separation of Duties (creator cannot self-approve/post)
  - **Stock Counts:** `draft → counting → submitted → reconciled / cancelled`
- **Insights, Audit & Print/Export:** Executive Dashboard, dedicated Inventory Balances & Movements Explorer (`/inventory`), 6 branch-scoped operational reports + CSV export, Audit Trail Viewer (`/audit-logs`), Role & Branch Access UI (`/settings/access`), and Print/PDF document detail drawers.
- **Enterprise UI ("Ledger Daylight"):** Responsive sidebar & mobile drawer, Light/Dark Mode toggle with persistence, and dynamic TH/EN i18n.

## UI Screenshots

| Executive Dashboard (Light) | Purchase Orders |
| :---: | :---: |
| ![Dashboard](docs/screenshots/dashboard-light.png) | ![Purchase Orders](docs/screenshots/purchase-orders.png) |

| Stock Transfers | Audit Trail (Dark Mode) |
| :---: | :---: |
| ![Stock Transfers](docs/screenshots/transfers.png) | ![Audit Trail Dark](docs/screenshots/audit-logs-dark.png) |

## Key Technical Decisions & Trade-offs

- **Modular Monolith (Elysia + Bun) over Microservices:** Keeps procurement, receiving, transfers, adjustments, and audit logging inside single PostgreSQL ACID transactions (`FOR UPDATE` row locks) without distributed-saga complexity.
- **Append-Only Stock Ledger + Database Triggers:** `stock_movements` and `audit_logs` are protected by PostgreSQL immutability triggers and a least-privilege `api_user` role (no `UPDATE`/`DELETE` grants), ensuring ledger-to-balance reconciliation (`StockReconciliationService`) can always detect tampering.
- **Fail-Closed Multi-Tenant & Branch Isolation:** Organization scope is derived from server-side memberships (forged `X-Active-Organization` headers return `403`), and zero-branch non-owner accounts fail closed instead of inheriting unrestricted access.
- **Stateful Cookie Sessions + CSRF + Scoped Lockout:** `HttpOnly; SameSite=Strict` cookies with Argon2id hashing, per-`(email, trustedClientIp)` + global account lockout thresholds, and explicit `TRUSTED_PROXIES` validation.

## Architecture Overview

```mermaid
flowchart LR
  Browser["Browser (React + Vite + TanStack Query)"] -->|HTTPS / TLS| Caddy["Caddy Reverse Proxy"]
  Caddy -->|"X-Forwarded-For (Trusted Proxy)"| Nginx["Nginx (Static Web + /api Proxy)"]
  Nginx -->|/api/v1/*| API["Elysia API (Bun + TypeScript)"]
  subgraph API["Elysia API (Modular Monolith)"]
    Guard["Auth · CSRF · Rate Limit · RBAC · Branch Scope"]
    Domain["Procurement · Receiving · Transfers · Adjustments · Counts · Reports"]
    Guard --> Domain
  end
  Domain -->|Drizzle ORM + Row Locks| PG["PostgreSQL 19 (Append-Only Ledger & Immutable Audit Triggers)"]
```

## Tech Stack

| Layer      | Technology                                                   |
| ---------- | ------------------------------------------------------------ |
| Frontend   | React + TypeScript + Vite, TanStack Query, Zustand, Tailwind |
| Backend    | Bun + Elysia + TypeScript                                    |
| Database   | PostgreSQL 19 + Drizzle ORM                                  |
| Testing    | Vitest (unit + integration) · Playwright E2E — see [Verification](docs/VERIFICATION.md) |
| Infra & CI | Docker Compose (`db`, `api`, `web` Nginx), Caddy HTTPS, GitHub Actions |

## Quickstart (Production Docker Stack)

1. Copy `.env.example` to `.env` and set strong secrets (`POSTGRES_PASSWORD`, `API_DB_PASSWORD`, `SESSION_SECRET`, optional `RESEND_API_KEY`).
2. Start PostgreSQL, run migrations, and seed demo data:
   ```bash
   docker compose up -d db
   bun run db:migrate
   bun run --cwd database src/seed-demo.ts
   ```
3. Build and launch the full stack:
   ```bash
   docker compose up -d --build db api web
   ```
4. Open **`http://localhost:5173`** in your browser.

For production VPS deployment with automatic HTTPS (`infra/docker/Caddyfile`) and daily automated backups (`scripts/backup-db.sh`), see **[Production Deployment Guide](docs/09-PRODUCTION-DEPLOY.md)**.

## Demo Accounts (Seeded via `seed-demo.ts`)

| Role    | Email                      | Password       | Scope |
| ------- | -------------------------- | -------------- | ----- |
| Owner   | `owner@stockflow.local`    | `Password!123` | Full organization + owner management |
| Admin   | `admin@stockflow.local`    | `Password!123` | Full operations + user approval |
| Manager | `manager@stockflow.local`  | `Password!123` | Procurement, inventory, reports |
| Staff   | `staff@stockflow.local`    | `Password!123` | Warehouse operations |
| Auditor | `auditor@stockflow.local`  | `Password!123` | Read-only + reports & audit trail |

## Verification Commands

```bash
bun run --cwd apps/api typecheck
bun run --cwd apps/web typecheck
bun run --cwd apps/web lint
bun run test:unit           # current count and result: docs/VERIFICATION.md
bun run test:integration    # requires PostgreSQL 19; current evidence: docs/VERIFICATION.md
bun run --cwd apps/web build
bunx playwright test --workers=1  # requires running stack; current evidence: docs/VERIFICATION.md
bun audit                   # 0 Critical / 0 High
```

## Verification Evidence

Current verification counts and run provenance are maintained in [docs/VERIFICATION.md](docs/VERIFICATION.md).
Historical reports remain in [Phase Gates](docs/12-PHASE-GATES.md) and [Security Remediation Report](docs/security/SECURITY_REMEDIATION_REPORT.md); they must not be interpreted as the current CI status.

## License

Copyright (c) 2026 Chaichana Kaewmunee

This project is licensed under the MIT License. See [LICENSE](LICENSE) for the full text.

The MIT License applies to this project's original code and documentation. Third-party
dependencies, assets, and other included materials remain under their respective
licenses; consult their package metadata and notices.

## Architecture & Documentation (`docs/`)

> **Source of Truth:** [Verification Evidence](docs/VERIFICATION.md) is authoritative for current test counts and provenance; [Security Regression Matrix](docs/security/SECURITY_REGRESSION_MATRIX.md) tracks security remediation. [Phase Gates](docs/12-PHASE-GATES.md) and documents `01`–`13` preserve project and historical gate evidence.

| # | Document | Content |
|---|----------|---------|
| 00 | [Master Project Plan](docs/00-MASTER-PROJECT-PLAN.md) | scope, vision, plan |
| 01 | [PRD](docs/01-PRD.md) | product requirements, users, features |
| 02 | [SRS](docs/02-SRS.md) | functional & non-functional requirements |
| 03 | [Architecture](docs/03-ARCHITECTURE.md) | modular monolith, layers, flows |
| 04 | [Database](docs/04-DATABASE.md) | ERD, tables, constraints, decisions |
| 05 | [API Specification](docs/05-API.md) | REST endpoints, contracts |
| 06 | [Business Rules](docs/06-BUSINESS-RULES.md) | domain model, state machines, rules |
| 07 | [Owner Decisions](docs/07-OWNER-DECISIONS.md) | 22 ODRs |
| 08 | [Security](docs/08-SECURITY.md) | threat model, security test cases |
| 09 | [Production Deployment](docs/09-PRODUCTION-DEPLOY.md) | VPS deploy, HTTPS Caddy, backups, UAT |
| 09b | [Testing Strategy](docs/09-TESTING.md) | pyramid, concurrency tests, gates |
| 10 | [Risk Register](docs/10-RISK-REGISTER.md) | tracked risks |
| 11 | [Roadmap](docs/11-ROADMAP.md) | phases 0–7, sequencing principles |
| 12 | [Phase Gates](docs/12-PHASE-GATES.md) | binary acceptance criteria & evidence |
| 13 | [File Structure](docs/13-FILE-STRUCTURE.md) | monorepo layout, conventions |
| SEC | [Security Regression Matrix](docs/security/SECURITY_REGRESSION_MATRIX.md) | 28/28 audit findings, fixes & evidence |
| SEC | [Security Remediation Report](docs/security/SECURITY_REMEDIATION_REPORT.md) | remediation summary & verification audit |
| OPS | [Operations & Recovery Drill](docs/OPERATIONS_RECOVERY_DRILL.md) | clean DB migration & backup/restore drill evidence |

## API Documentation (Swagger / OpenAPI)

Interactive OpenAPI 3.1.0 documentation is generated directly from Elysia route definitions via `@elysiajs/openapi`:

- **Swagger UI (Local Dev):** `http://localhost:3000/api/docs`
- **OpenAPI JSON Spec:** `http://localhost:3000/api/docs/json`

### Authentication in Swagger UI
1. Call `POST /api/v1/auth/login` with valid credentials — the API sets the `HttpOnly` `SameSite=Strict` `sf_session` cookie and returns a `csrfToken`.
2. Pass `X-Active-Organization: <organization-uuid>` on tenant-scoped endpoints and `X-CSRF-Token: <csrfToken>` on mutating requests (`POST`, `PATCH`, `PUT`, `DELETE`).

### Production Security
- Swagger UI (`/api/docs` and `/api/docs/json`) is **disabled by default** when `NODE_ENV=production` (returns `404`).
- To explicitly enable it in a controlled staging environment, set `ENABLE_SWAGGER=true`. Strict API CSP (`default-src 'none'`) remains enforced on all `/api/v1/*` routes.
