# STOCKFLOW — Multi-Branch Inventory & Procurement Management System

Full-stack multi-tenant (multi-organization, multi-branch) inventory and procurement platform with a strict append-only stock ledger, row-locked concurrency control, RBAC, and full workflow support (purchase orders, goods receiving with idempotency, stock transfers, stocktaking, and CSV-exportable reports).

**Status: Phase 7 — Production Hardening (Gates 1–6 passed).**

## Stack

| Layer      | Technology                                                   |
| ---------- | ------------------------------------------------------------ |
| Frontend   | React + TypeScript + Vite, TanStack Query, Zustand, Tailwind |
| Backend    | Bun + Elysia + TypeScript                                    |
| Database   | PostgreSQL 17 + Drizzle ORM                                  |
| Testing    | Vitest · Integration (real PG) · Playwright E2E              |
| Deployment | Docker Compose (`db`, `api`, `web` Nginx)                    |

## Quickstart (Local Development)

1. Install dependencies:
   ```bash
   bun install --frozen-lockfile
   ```
2. Configure environment:
   ```bash
   cp .env.example .env
   # Set DATABASE_URL and a strong SESSION_SECRET (>= 32 chars)
   ```
3. Start PostgreSQL and run migrations:
   ```bash
   docker compose up -d db
   bun run db:migrate
   ```
4. Start API and Web dev servers:
   ```bash
   bun run dev:api   # http://localhost:3000
   bun run dev:web   # http://localhost:5173
   ```
5. Register your first user via `POST /api/v1/auth/register` (or log in at `http://localhost:5173/login`).

## Production Docker Compose

```bash
SESSION_SECRET="replace-with-32-plus-char-random-secret" docker compose up -d --build
```
- `web`: Nginx serving `apps/web/dist` and proxying `/api` and `/health` on port `5173`
- `api`: Bun compiled server on port `3000`
- `db`: PostgreSQL 17 on host port `15432`

## Verification Commands

```bash
bun run typecheck
bun run lint
bun run test:unit
bun run test:integration
bun run build
bunx playwright test
```

## Database Backup & Restore

Backup (custom format):
```bash
docker exec stockflow-db pg_dump -U stockflow -Fc stockflow > stockflow.dump
```

Restore to a fresh database:
```bash
docker exec stockflow-db psql -U stockflow -d postgres -c "CREATE DATABASE stockflow_restore;"
docker exec -i stockflow-db pg_restore -U stockflow -d stockflow_restore < stockflow.dump
```

## Architecture & Documentation (`docs/`)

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
| 09 | [Testing Strategy](docs/09-TESTING.md) | pyramid, concurrency tests, gates |
| 10 | [Risk Register](docs/10-RISK-REGISTER.md) | tracked risks |
| 11 | [Roadmap](docs/11-ROADMAP.md) | phases 0–7, sequencing principles |
| 12 | [Phase Gates](docs/12-PHASE-GATES.md) | binary acceptance criteria & evidence |
| 13 | [File Structure](docs/13-FILE-STRUCTURE.md) | monorepo layout, conventions |
