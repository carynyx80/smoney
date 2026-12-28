import { describe, expect, it } from 'vitest';
import { toMicro } from '@okxmoney/shared';
import { isInvited, privateTestCaps } from './access';

const live = { PAPER_MODE: 'false' };

describe('private real-money test', () => {
  it('lets nobody in unless they are invited', () => {
    expect(isInvited(live, 'x', 'anyone')).toBe(false);
    expect(isInvited({ ...live, INVITED_X_HANDLES: ' , ' }, 'x', '')).toBe(false);
    const e = { ...live, INVITED_X_HANDLES: '@OkxMoneyInk, friend' };
    expect(isInvited(e, 'x', 'okxmoneyink')).toBe(true);
    expect(isInvited(e, 'x', 'okxmoneyin')).toBe(false);
    expect(isInvited(e, 'github', 'okxmoneyink')).toBe(false);
  });

  it('caps payments until launch, and leaves paper mode alone', () => {
    expect(privateTestCaps(live)).toEqual({ perPayment: toMicro('20'), perDay: toMicro('50') });
    expect(privateTestCaps({ ...live, PRIVATE_MAX_PAYMENT_USD: 'lots' })?.perPayment).toBe(toMicro('20'));
    expect(privateTestCaps({ ...live, PRIVATE_MAX_PAYMENT_USD: '5' })?.perPayment).toBe(toMicro('5'));
    expect(privateTestCaps({ ...live, PUBLIC_LAUNCH: 'true' })).toBeNull();
    expect(privateTestCaps({})).toBeNull();
    expect(privateTestCaps({ PAPER_MODE: true })).toBeNull();
    expect(privateTestCaps({ PAPER_MODE: false })).not.toBeNull();
    expect(isInvited({}, 'x', 'anyone')).toBe(true);
  });
});
