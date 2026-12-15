export const DECIMAL_3 = /^\d+(\.\d{1,3})?$/;

export function parseMilliUnits(value: string): bigint {
  const normalized = value.trim();
  if (!DECIMAL_3.test(normalized)) {
    throw new Error('Value must be a non-negative decimal with up to 3 places');
  }

  const parts = normalized.split('.');
  const whole = parts[0] ?? '0';
  const fraction = parts[1] ?? '';
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
}

export function milliUnitsToDecimal(value: bigint): string {
  if (value < 0n) return `-${milliUnitsToDecimal(-value)}`;
  const whole = value / 1000n;
  const fraction = (value % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}
