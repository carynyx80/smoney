/**
 * Real money starts closed. Outside paper mode only the X accounts in INVITED_X_HANDLES can sign in and
 * small limits apply, until PUBLIC_LAUNCH=true. Missing settings mean nobody gets in, never everybody.
 */
import { normaliseHandle, toMicro } from '@okxmoney/shared';

type Bag = Record<string, unknown>;
const str = (e: Bag, k: string) => String(e[k] ?? '').trim();
const isPaper = (e: Bag) => !['false', '0', 'no', 'off'].includes((str(e, 'PAPER_MODE') || 'true').toLowerCase());

export function isPrivateTest(e: Bag): boolean {
  return !isPaper(e) && str(e, 'PUBLIC_LAUNCH').toLowerCase() !== 'true';
}

export function isInvited(e: Bag, platform: string, handle: string): boolean {
  if (!isPrivateTest(e)) return true;
  const invited = str(e, 'INVITED_X_HANDLES').split(',').map((h) => normaliseHandle(h)).filter(Boolean);
  return platform === 'x' && invited.includes(normaliseHandle(handle));
}

function amount(e: Bag, key: string, fallback: string): bigint {
  const v = str(e, key);
  return toMicro(/^\d+(\.\d{1,6})?$/.test(v) ? v : fallback);
}

/** Ceilings during the private test, on top of the normal limits. Null once launched (and in paper mode). */
export function privateTestCaps(e: Bag): { perPayment: bigint; perDay: bigint } | null {
  if (!isPrivateTest(e)) return null;
  return { perPayment: amount(e, 'PRIVATE_MAX_PAYMENT_USD', '20'), perDay: amount(e, 'PRIVATE_MAX_DAILY_USD', '50') };
}
