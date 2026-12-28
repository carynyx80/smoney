import { toMicro } from './money';

export type TierId = 'FREE' | 'BRONZE' | 'SILVER' | 'GOLD';
export interface Tier {
  id: TierId;
  name: string;
  /** whole $Okxmoney tokens */
  minStake: number;
  /** fee discount in bps of the fee (2500 = 25% off) */
  feeDiscountBps: number;
  monthlySendLimit: bigint;
  monthlyCardLimit: bigint;
  /** weight for holder rewards */
  rewardWeight: number;
}

export const TIERS: Tier[] = [
  { id: 'FREE', name: 'Free', minStake: 0, feeDiscountBps: 0, monthlySendLimit: toMicro('5000'), monthlyCardLimit: toMicro('2000'), rewardWeight: 0 },
  { id: 'BRONZE', name: 'Bronze', minStake: 1_000, feeDiscountBps: 1000, monthlySendLimit: toMicro('15000'), monthlyCardLimit: toMicro('5000'), rewardWeight: 1 },
  { id: 'SILVER', name: 'Silver', minStake: 10_000, feeDiscountBps: 2500, monthlySendLimit: toMicro('50000'), monthlyCardLimit: toMicro('15000'), rewardWeight: 1.25 },
  { id: 'GOLD', name: 'Gold', minStake: 100_000, feeDiscountBps: 5000, monthlySendLimit: toMicro('250000'), monthlyCardLimit: toMicro('50000'), rewardWeight: 1.5 },
];

export function tierForStake(tokens: number): Tier {
  let t = TIERS[0]!;
  for (const tier of TIERS) if (tokens >= tier.minStake) t = tier;
  return t;
}

export function getTier(id: TierId): Tier {
  return TIERS.find((t) => t.id === id) ?? TIERS[0]!;
}
