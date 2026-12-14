# Operations & Disaster Recovery Drill Evidence

**Date:** 2026-12-14  
**Database Engine:** PostgreSQL 17 (Docker container `stockflow-db`)  
**Drill Type:** Clean Empty DB Migration + Logical Backup (`pg_dump -Fc`) & Full Restore (`pg_restore`)

---

## 1. Clean Empty Database Migration Drill

Verified that all SQL migrations apply cleanly from scratch on an empty PostgreSQL 17 database without manual intervention.

- **Target:** Temporary empty database `stockflow_clean_drill`
- **Command:** `bun run db:migrate`
- **Result:** `applied 13 migration(s), skipped 0 already applied` (`0000_minor_carnage.sql` through `0013_pending_user_org_binding.sql`)
- **Schema Verification:** `34` tables created in `public` schema, `0` errors.

---

## 2. Backup & Restore Drill (RPO / RTO Evidence)

Verified end-to-end logical backup and full restoration into a fresh database, followed by row-count parity checks across core business, ledger, and audit tables.

| Metric | Measured Result |
|---|---|
| Backup Command | `pg_dump -U stockflow -Fc -f /tmp/drill-backup.dump stockflow` |
| Backup Duration | **399 ms** |
| Dump Artifact Size | **1,622,529 bytes** (~1.55 MB) |
| Restore Command | `pg_restore -U stockflow -d stockflow_restore_drill --no-owner --no-privileges /tmp/drill-backup.dump` |
| Restore Duration (RTO) | **580 ms** |

### Row-Count Parity Check

| Table | Source (`stockflow`) | Restored (`stockflow_restore_drill`) | Status |
|---|---:|---:|---|
| `organizations` | 917 | 917 | MATCH |
| `users` | 2,759 | 2,759 | MATCH |
| `products` | 1,129 | 1,129 | MATCH |
| `stock_balances` | 625 | 625 | MATCH |
| `stock_movements` | 1,394 | 1,394 | MATCH |
| `audit_logs` | 2,685 | 2,685 | MATCH |

---

### Post-Restore Ledger-to-Balance Reconciliation Check

After `pg_restore` into `stockflow_recon_drill`, ran the ledger reconciliation invariant (`stock_balances.quantity = COALESCE(SUM(stock_movements.quantity), 0)`) across all restored balances:

| Metric | Count | Notes |
|---|---:|---|
| Total `stock_balances` rows checked | 638 | All organizations in restored DB |
| Matched (`diff = 0`) | 622 | 100% of production/workflow rows reconciled with zero drift |
| Intentional test-fixture mismatches | 16 | Deliberate negative-control rows inserted by `reconciliation.test.ts` (`Recon *` test orgs) to verify mismatch detection |

---

## 3. Scope Caveats & Known Operational Boundaries (Production Checklist)

> **Important Scope Note:** The `580 ms` restore time above was measured against a `1.55 MB` test dataset (`~9,500` core rows). It proves logical backup/restore correctness and schema/row-count parity, **not** production-scale RTO/RPO SLA. Before production go-live, repeat this drill against production-representative volume and run `StockReconciliationService.reconcile()` on the restored database to verify ledger-to-balance integrity.

- Scheduled daily backups (`scripts/backup-db.sh`) must be wired to host cron/systemd timer and off-site storage (S3/R2/B2) on the production VPS.
- `TRUSTED_PROXIES`, `SESSION_SECRET`, `POSTGRES_PASSWORD`, and `API_DB_PASSWORD` must be set to unique production values before exposing via Caddy HTTPS (`infra/docker/Caddyfile`).
- Default demo accounts (`database/src/seed-demo.ts`) are blocked when `NODE_ENV=production` unless `ALLOW_DEMO_SEED=true` is explicitly set.
