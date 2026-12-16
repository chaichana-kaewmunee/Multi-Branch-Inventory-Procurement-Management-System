# STOCKFLOW — Project File Structure

**Status:** v1.0.0 — Implemented (Baseline Spec)
Target layout (Bun workspaces monorepo). Folders are created per phase need —
no empty scaffolding (proposal §8: avoid overengineering).

```
stockflow/
├── apps/
│   ├── api/                         # Elysia backend
│   │   ├── src/
│   │   │   ├── app.ts               # plugin wiring, route registration
│   │   │   ├── server.ts            # listen, graceful shutdown
│   │   │   ├── plugins/
│   │   │   │   ├── database.ts      # Drizzle client + tx helper
│   │   │   │   ├── authentication.ts# session resolution
│   │   │   │   ├── authorization.ts # requirePermission, branch scope
│   │   │   │   ├── error-handler.ts # domain error → HTTP mapping
│   │   │   │   ├── request-context.ts# tenant/user/request-id context
│   │   │   │   ├── csrf.ts
│   │   │   │   └── rate-limit.ts
│   │   │   └── modules/
│   │   │       ├── auth/            # routes/service/schema per module
│   │   │       ├── organizations/
│   │   │       ├── members/
│   │   │       ├── products/
│   │   │       ├── warehouses/
│   │   │       ├── inventory/       # balances, ledger, adjustments
│   │   │       ├── suppliers/
│   │   │       ├── procurement/      # purchase orders
│   │   │       ├── receiving/       # goods receipts
│   │   │       ├── transfers/
│   │   │       ├── stocktaking/
│   │   │       ├── reports/
│   │   │       └── audit/
│   │   ├── scripts/                # scheduled maintenance tasks
│   │   └── tests/
│   │       ├── unit/                # Vitest, no DB
│   │       ├── integration/         # real PostgreSQL (docker)
│   │       ├── concurrency/        # C-01…C-08
│   │       └── fixtures/            # factories + two-org seed
│   │
│   └── web/                         # React + Vite frontend
│       ├── src/
│       │   ├── app/                  # router, providers, layouts
│       │   ├── features/             # one folder per domain feature
│       │   │   ├── auth/ dashboard/ products/ warehouses/
│       │   │   ├── inventory/ procurement/ receiving/ transfers/
│       │   │   ├── stocktaking/ reports/ members/ audit/
│       │   ├── components/ui/        # buttons, tables, modals, forms
│       │   ├── hooks/ lib/ stores/ types/
│       │   ├── i18n/                 # th.ts, en.ts dictionaries
│       │   └── main.tsx
│       └── tests/e2e/               # Playwright specs
│
├── packages/
│   ├── contracts/                   # shared request/response DTOs (TypeBox)
│   ├── shared/                      # pure helpers reused by both apps
│   └── config/                      # shared tsconfig / lint presets
│
├── database/
│   ├── schema/                      # Drizzle table definitions (single source)
│   ├── migrations/                  # generated SQL migrations
│   ├── seeds/                       # dev seed + demo org
│   └── scripts/                     # reconciliation.sql, backup.sh
│
├── docs/                            # ← this planning set (00–13)
├── infra/
│   └── docker/                      # Dockerfiles (api, web), nginx conf
├── .github/workflows/               # CI: typecheck, lint, test, build
├── docker-compose.yml               # postgres + api + web (dev & prod-like)
├── package.json                     # workspaces: apps/*, packages/*
├── bun.lock
├── .env.example
├── .gitignore
└── README.md
```

## Module internal layout (backend, per module — created on demand)

```
inventory/
├── inventory.routes.ts       # Elysia route registration + schemas
├── inventory.controller.ts   # thin: parse → call service → map errors
├── inventory.schemas.ts       # TypeBox request/response
├── application/              # use cases, transaction orchestration
├── domain/                   # entities, policies, errors (no Elysia/Drizzle imports)
├── infrastructure/           # Drizzle repositories
└── inventory.test.ts
```

Rules:
- `domain/` imports nothing from `apps/api` infrastructure or Elysia.
- Controllers hold no business logic; repositories are the only SQL layer;
  application services own transactions (proposal §4.2).
- `database/schema` is the single source of truth for Drizzle tables;
  migrations are generated, never hand-edited after being applied anywhere.

## Frontend feature layout (per feature)

```
features/products/
├── api/          # TanStack Query hooks (queryKeys, fetchers)
├── components/   # feature-specific components
├── pages/        # routed screens
└── types.ts      # view models (contracts imported from packages/contracts)
```

## Naming conventions

- REST resources plural kebab-case: `/purchase-orders/:id/approve`.
- Files: `kebab-case.ts`; React components `PascalCase.tsx`.
- Permission strings: `module.action` (e.g. `inventory.adjust.post`).
- DB: snake_case tables/columns; migration names `NNNN_description.sql`.
