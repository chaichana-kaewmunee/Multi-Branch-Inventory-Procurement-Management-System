import { describe, expect, it } from 'vitest';
import { parseConfig } from '../../src/config';

const SECRET = 'x'.repeat(32);
const valid = {
  DATABASE_URL: 'postgresql://stockflow:stockflow@localhost:15432/stockflow',
  SESSION_SECRET: SECRET,
};

describe('parseConfig (fail closed)', () => {
  it('accepts a complete config and applies defaults', () => {
    const cfg = parseConfig(valid);
    expect(cfg.port).toBe(3000);
    expect(cfg.nodeEnv).toBe('production');
    expect(cfg.corsOrigins).toEqual(['http://localhost:5173']);
    expect(cfg.sessionSecret).toBe(SECRET);
  });

  it('throws when DATABASE_URL is missing or blank', () => {
    expect(() => parseConfig({ ...valid, DATABASE_URL: undefined })).toThrow(
      'Missing required environment variable: DATABASE_URL',
    );
    expect(() => parseConfig({ ...valid, DATABASE_URL: '   ' })).toThrow(
      'Missing required environment variable: DATABASE_URL',
    );
  });

  it('throws when SESSION_SECRET is missing', () => {
    expect(() => parseConfig({ ...valid, SESSION_SECRET: undefined })).toThrow(
      'Missing required environment variable: SESSION_SECRET',
    );
  });

  it('rejects the example placeholder secret', () => {
    expect(() =>
      parseConfig({ ...valid, SESSION_SECRET: 'change-me-to-a-long-random-string' }),
    ).toThrow('still the example placeholder');
  });

  it('rejects a secret shorter than 32 characters', () => {
    expect(() => parseConfig({ ...valid, SESSION_SECRET: 'short' })).toThrow(
      'at least 32 characters',
    );
  });

  it.each(['0', '65536', '-1', '3000abc', '1.5'])('rejects invalid PORT %s', (port) => {
    expect(() => parseConfig({ ...valid, PORT: port })).toThrow('PORT must be an integer');
  });

  it('parses comma-separated CORS_ORIGIN and trims whitespace', () => {
    const cfg = parseConfig({ ...valid, CORS_ORIGIN: 'http://a.com, http://b.com ,http://c.com' });
    expect(cfg.corsOrigins).toEqual(['http://a.com', 'http://b.com', 'http://c.com']);
  });

  it('ignores empty entries in CORS_ORIGIN', () => {
    const cfg = parseConfig({ ...valid, CORS_ORIGIN: 'http://a.com,,http://b.com,' });
    expect(cfg.corsOrigins).toEqual(['http://a.com', 'http://b.com']);
  });

  it('falls back to default when CORS_ORIGIN is empty', () => {
    const cfg = parseConfig({ ...valid, CORS_ORIGIN: '' });
    expect(cfg.corsOrigins).toEqual(['http://localhost:5173']);
  });
});
