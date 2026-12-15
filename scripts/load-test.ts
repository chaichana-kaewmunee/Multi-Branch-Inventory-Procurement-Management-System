/**
 * Repeatable HTTP Load & Concurrency Benchmark for StockFlow API.
 * Pre-defined SLO targets (evaluated after run):
 *   - Read p95 latency <= 250 ms
 *   - Error rate (5xx or network error) == 0%
 *
 * Usage:
 *   API_URL=http://127.0.0.1:3000 CONCURRENCY=20 REQUESTS=200 bun run scripts/load-test.ts
 */

const baseUrl = process.env.API_URL ?? 'http://127.0.0.1:3000';
const concurrency = Number(process.env.CONCURRENCY ?? '20');
const totalRequests = Number(process.env.REQUESTS ?? '200');
const targetP95Ms = Number(process.env.TARGET_P95_MS ?? '250');
const endpoint = process.env.ENDPOINT ?? '/health/ready';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx]!;
}

async function main() {
  const latencies: number[] = [];
  let okCount = 0;
  let errorCount = 0;
  let issued = 0;

  const startedAll = performance.now();

  async function worker() {
    while (true) {
      const myIdx = issued++;
      if (myIdx >= totalRequests) break;
      const t0 = performance.now();
      try {
        const res = await fetch(`${baseUrl}${endpoint}`, {
          headers: { 'x-request-id': `load-${Date.now()}-${myIdx}` },
        });
        const elapsed = performance.now() - t0;
        latencies.push(elapsed);
        if (res.status >= 200 && res.status < 400) {
          okCount++;
        } else {
          errorCount++;
        }
      } catch {
        latencies.push(performance.now() - t0);
        errorCount++;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const totalSec = (performance.now() - startedAll) / 1000;

  latencies.sort((a, b) => a - b);
  const p50 = percentile(latencies, 50);
  const p95 = percentile(latencies, 95);
  const p99 = percentile(latencies, 99);
  const errorRate = (errorCount / totalRequests) * 100;
  const rps = totalRequests / totalSec;

  const summary = {
    endpoint: `${baseUrl}${endpoint}`,
    concurrency,
    totalRequests,
    okCount,
    errorCount,
    errorRatePct: Number(errorRate.toFixed(2)),
    throughputRps: Number(rps.toFixed(1)),
    p50Ms: Number(p50.toFixed(2)),
    p95Ms: Number(p95.toFixed(2)),
    p99Ms: Number(p99.toFixed(2)),
    sloTargetP95Ms: targetP95Ms,
    sloPassed: p95 <= targetP95Ms && errorCount === 0,
  };

  console.log(JSON.stringify(summary, null, 2));
  if (!summary.sloPassed) {
    process.exit(1);
  }
}

await main();
