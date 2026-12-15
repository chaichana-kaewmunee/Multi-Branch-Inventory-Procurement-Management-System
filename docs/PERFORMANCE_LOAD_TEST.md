# Performance & Load Testing Plan and Baseline

**Status:** Targets Defined & Repeatable Harness Shipped (`scripts/load-test.ts`)

---

## 1. Pre-Defined Acceptance Criteria (Set Before Execution)

| Metric | Target (SLO) | Scope |
|---|---|---|
| Read API `p95` Latency | `<= 250 ms` | `/health/ready`, catalog, reports |
| Write API `p95` Latency | `<= 500 ms` | PO, GRN, Transfers, Adjustments |
| Server Error Rate (`5xx`) | `0.00%` | All endpoints under nominal concurrency |
| Stock Ledger Integrity | `0` mismatches | `StockReconciliationService.reconcile()` post-load |
| Deadlock / Lost-Update Rate | `0` silent corruptions | Row-locked `FOR UPDATE` transactions |

---

## 2. Repeatable Load Test Command

```bash
# Start stack (db + api) then run:
API_URL=http://127.0.0.1:3000 CONCURRENCY=20 REQUESTS=200 TARGET_P95_MS=250 bun run scripts/load-test.ts
```

The script exits with code `1` if `p95 > TARGET_P95_MS` or `errorCount > 0`.

---

## 3. Verified Database Concurrency & Query Plan Baselines

### Hot-Path Index Verification (`EXPLAIN (ANALYZE, BUFFERS)` on PostgreSQL 17)
- `stock_balances`: `Index Scan using stock_balances_org_product_idx` — **0.050 ms**
- `stock_movements`: `Index Scan Backward using stock_movements_wh_product_idx` — **0.017 ms**
- `purchase_orders`: `Index Scan using purchase_orders_org_status_idx` — **0.014 ms**

### Concurrent Transaction Stress Suites (Verified in CI on PostgreSQL 17)
- `apps/api/tests/integration/concurrency-stock.test.ts` — concurrent deductions never breach `quantity >= 0`
- `apps/api/tests/integration/data-integrity-invariants.test.ts` — 5x concurrent transfer dispatch + 5x concurrent receive + 5x concurrent GRN post reconcile with **0** ledger mismatches
- `apps/api/tests/integration/goods-receipt-concurrency.test.ts` — concurrent GRN retries & over-receive guards
- `apps/api/tests/integration/purchase-order-transition-race.test.ts` — concurrent PO transitions serialized via `FOR UPDATE`
