import { describe, it, expect } from 'vitest';
import { computeFee, splitFee, FEE_SPLIT_BPS, quoteSend, toMicro, fromMicro, formatUsd } from './index';

describe('fees', () => {
  it('split sums to 10000 bps', () => {
    expect(FEE_SPLIT_BPS.BURN + FEE_SPLIT_BPS.HOLDER_REWARDS + FEE_SPLIT_BPS.OPS).toBe(10000);
  });
  it('split always sums to fee, remainder to OPS', () => {
    for (const f of [0n, 1n, 7n, 99n, 100000n, 123457n]) {
      const s = splitFee(f);
      expect(s.burn + s.holderRewards + s.ops).toBe(f);
      expect(s.ops).toBeGreaterThanOrEqual(s.holderRewards);
    }
    expect(splitFee(100n)).toEqual({ burn: 10n, holderRewards: 0n, ops: 90n });
    expect(splitFee(7n)).toEqual({ burn: 0n, holderRewards: 0n, ops: 7n });
  });
  it('internal is free, escrow is 1% with $0.10 min', () => {
    expect(computeFee(toMicro('25'), 'INTERNAL')).toBe(0n);
    expect(computeFee(toMicro('25'), 'ESCROW')).toBe(toMicro('0.25'));
    expect(computeFee(toMicro('5'), 'ESCROW')).toBe(toMicro('0.10'));
    expect(computeFee(toMicro('100'), 'CASH_OUT', 'GOLD')).toBe(toMicro('0.50'));
  });
  it('quoteSend', () => {
    const q = quoteSend(toMicro('25'), false);
    expect(q.total).toBe(toMicro('25.25'));
  });
  it('money formatting', () => {
    expect(fromMicro(toMicro('1234.5'))).toBe('1234.50');
    expect(formatUsd(toMicro('1234.5'))).toBe('$1,234.50');
    expect(() => toMicro('1.2345678')).toThrow();
  });
});
