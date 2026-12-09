/** All money is integer micro-USDC (6 decimals) as bigint. Never floats. */
export const MICRO = 1_000_000n;

/** "25.00" | "25" | "0.1" -> 25000000n. Throws on invalid input. */
export function toMicro(input: string | number): bigint {
  const s = typeof input === 'number' ? input.toFixed(6) : input.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new Error(`Invalid amount: ${input}`);
  const [whole, frac = ''] = s.split('.');
  return BigInt(whole!) * MICRO + BigInt((frac + '000000').slice(0, 6));
}

/** 25000000n -> "25.00" (2dp by default, rounds half up toward +inf for display only) */
export function fromMicro(micro: bigint, dp = 2): string {
  const neg = micro < 0n;
  let v = neg ? -micro : micro;
  const scale = 10n ** BigInt(6 - dp);
  if (dp < 6) v = (v + scale / 2n) / scale; else v = v;
  const div = 10n ** BigInt(dp);
  const whole = v / div;
  const frac = (v % div).toString().padStart(dp, '0');
  return `${neg ? '-' : ''}${whole}${dp > 0 ? '.' + frac : ''}`;
}

/** Display: $1,234.56 */
export function formatUsd(micro: bigint): string {
  const [w, f] = fromMicro(micro, 2).split('.');
  const neg = w!.startsWith('-');
  const digits = neg ? w!.slice(1) : w!;
  return `${neg ? '-' : ''}$${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${f}`;
}

export function compactNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

/** amount * bps / 10000, floor */
export function bpsOf(amount: bigint, bps: number | bigint): bigint {
  return (amount * BigInt(bps)) / 10_000n;
}
