import { describe, expect, it } from 'vitest';
import { milliUnitsToDecimal, parseMilliUnits } from '../../src/inventory/quantity.js';

describe('quantity precision', () => {
  it('accepts the NUMERIC(18,3) maximum and preserves it as integer milli-units', () => {
    const quantity = parseMilliUnits('999999999999999.999');

    expect(quantity).toBe(999999999999999999n);
    expect(milliUnitsToDecimal(quantity)).toBe('999999999999999.999');
  });

  it('rejects values above NUMERIC(18,3) while allowing leading zeroes', () => {
    expect(parseMilliUnits('0000000000000001.25')).toBe(1250n);
    expect(() => parseMilliUnits('1000000000000000')).toThrow();
  });

  it('accepts trimmed non-negative values and rejects negative or over-scale values', () => {
    expect(parseMilliUnits(' 0.125 ')).toBe(125n);
    expect(() => parseMilliUnits('-0.001')).toThrow();
    expect(() => parseMilliUnits('1.2345')).toThrow();
  });
});
