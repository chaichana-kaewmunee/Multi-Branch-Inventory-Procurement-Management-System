import { describe, expect, it } from 'vitest';
import { createRateLimiter } from '../../src/auth/rate-limit.js';

describe('rate limiter (SEC-16 support)', () => {
  it('allows up to the limit then blocks within the window', () => {
    const now = 0;
    const limiter = createRateLimiter(3, 1000, () => now);
    expect(limiter.hit('k')).toBe(true);
    expect(limiter.hit('k')).toBe(true);
    expect(limiter.hit('k')).toBe(true);
    expect(limiter.hit('k')).toBe(false);
  });

  it('opens a fresh window after windowMs', () => {
    let now = 0;
    const limiter = createRateLimiter(1, 1000, () => now);
    expect(limiter.hit('k')).toBe(true);
    expect(limiter.hit('k')).toBe(false);
    now = 1000;
    expect(limiter.hit('k')).toBe(true);
  });

  it('keeps keys independent and reset clears a key', () => {
    const limiter = createRateLimiter(1, 60_000);
    expect(limiter.hit('a')).toBe(true);
    expect(limiter.hit('a')).toBe(false);
    expect(limiter.hit('b')).toBe(true);
    limiter.reset('a');
    expect(limiter.hit('a')).toBe(true);
  });

  it('fails closed when full after pruning expired windows so existing keys are not evicted', () => {
    let now = 0;
    const limiter = createRateLimiter(1, 1000, () => now, 2);
    expect(limiter.hit('a')).toBe(true);
    expect(limiter.hit('b')).toBe(true);
    expect(limiter.hit('a')).toBe(false);

    // Map is full (a, b); admitting 'c' fails closed without evicting 'a' or 'b'
    expect(limiter.hit('c')).toBe(false);
    expect(limiter.hit('a')).toBe(false);
    expect(limiter.hit('b')).toBe(false);

    now = 1000;
    expect(limiter.hit('c')).toBe(true);
  });

  it('resetPrefix clears all matching account-IP lockout entries without affecting other accounts (SF-02)', () => {
    const limiter = createRateLimiter(1, 60_000);
    expect(limiter.hit('alice@example.com:10.0.0.1')).toBe(true);
    expect(limiter.hit('alice@example.com:10.0.0.1')).toBe(false);
    expect(limiter.hit('alice@example.com:10.0.0.2')).toBe(true);
    expect(limiter.hit('alice@example.com:10.0.0.2')).toBe(false);
    expect(limiter.hit('bob@example.com:10.0.0.1')).toBe(true);
    expect(limiter.hit('bob@example.com:10.0.0.1')).toBe(false);

    limiter.resetPrefix('alice@example.com:');

    expect(limiter.hit('alice@example.com:10.0.0.1')).toBe(true);
    expect(limiter.hit('alice@example.com:10.0.0.2')).toBe(true);
    expect(limiter.hit('bob@example.com:10.0.0.1')).toBe(false);
  });
});
