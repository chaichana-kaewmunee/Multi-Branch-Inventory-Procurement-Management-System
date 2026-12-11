/**
 * Fixed-window in-memory rate limiter. Single-instance only (accepted for V1,
 * see docs/08-SECURITY.md §9). Keys are arbitrary strings, e.g. `ip:1.2.3.4`.
 */
export type RateLimiter = {
  /** Returns true if the hit is allowed, false if the window limit is exceeded. */
  hit(key: string): boolean;
  reset(key: string): void;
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
    while (windows.size >= maxEntries) {
      const oldest = windows.keys().next().value;
      if (oldest === undefined) break;
      windows.delete(oldest);
    }
  }

  return {
    hit(key) {
      const current = now();
      const entry = windows.get(key);
      if (!entry || current - entry.start >= windowMs) {
        if (!entry && windows.size >= maxEntries) {
          prune(current);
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
  };
}
