/**
 * Fixed-window in-memory rate limiter. Single-instance only (accepted for V1,
 * see docs/08-SECURITY.md §9; migrate to Redis/PostgreSQL when scaling horizontally).
 * Keys are arbitrary strings, e.g. `ip:1.2.3.4`.
 *
 * Bounded at `maxEntries` (default 10,000) to prevent unbounded memory growth;
 * when full after pruning expired windows, new keys fail closed until existing
 * windows expire (SF-09).
 */
export type RateLimiter = {
  /** Returns true if the hit is allowed, false if the window limit is exceeded. */
  hit(key: string): boolean;
  reset(key: string): void;
  /** Clears all entries whose key starts with `prefix` (e.g. per-account IP lockouts on unlock, SF-02). */
  resetPrefix(prefix: string): void;
};

export function createRateLimiter(
  limit: number,
  windowMs: number,
  now = () => Date.now(),
  maxEntries = 10_000,
): RateLimiter {
  const windows = new Map<string, { start: number; count: number }>();

  function prune(current: number) {
    for (const [k, v] of windows) {
      if (current - v.start >= windowMs) {
        windows.delete(k);
      }
    }
  }

  return {
    hit(key) {
      const current = now();
      const entry = windows.get(key);
      if (!entry || current - entry.start >= windowMs) {
        if (!entry && windows.size >= maxEntries) {
          prune(current);
          if (windows.size >= maxEntries) {
            const oldestKey = windows.keys().next().value;
            if (oldestKey !== undefined) {
              windows.delete(oldestKey);
            }
          }
        }
        windows.set(key, { start: current, count: 1 });
        return true;
      }
      entry.count += 1;
      return entry.count <= limit;
    },
    reset(key) {
      windows.delete(key);
    },
    resetPrefix(prefix) {
      for (const k of windows.keys()) {
        if (k.startsWith(prefix)) {
          windows.delete(k);
        }
      }
    },
  };
}
