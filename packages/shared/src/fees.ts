import { bpsOf, toMicro } from './money';
import { getTier, type TierId } from './tiers';

/** All fee config in one place. bps = basis points (100 = 1%). */
export const FEE_CONFIG = {
  internalTransferBps: 0,
  escrowTransferBps: 100,
  cashOutBps: 100,
  minFee: toMicro('0.10'),
  onRampSpreadBps: 50,
  offRampFxSpreadBps: 50,
  cardFxSpreadBps: 50,
  swapUsdtSpreadBps: 10,
} as const;

/** Fee split, must sum to 10000. Rounding remainder goes to OPS. */
/**
 * Where every fee goes. BURN: buys back and burns $Okxmoney (from token launch). OPS: the Okxmoney treasury,
 * which pays airdrops, marketing and running Okxmoney. HOLDER_REWARDS is kept for the ledger shape but gets nothing.
 */
export const FEE_SPLIT_BPS = { BURN: 1000, HOLDER_REWARDS: 0, OPS: 9000 } as const;

export const LIMITS = {
  minPayment: toMicro('1'),
  maxPaymentUnverified: toMicro('1000'),
  maxPaymentVerified: toMicro('10000'),
  escrowDays: 30,
  reminderDays: [7, 21, 28],
  dailySendUnverified: toMicro('2500'),
  dailySendVerified: toMicro('25000'),
} as const;

export type FeeKind = 'INTERNAL' | 'ESCROW' | 'CASH_OUT';

function applyDiscount(fee: bigint, tier: TierId = 'FREE'): bigint {
  const d = getTier(tier).feeDiscountBps;
  return fee - bpsOf(fee, d);
}

/** Fee for a send/cash-out. Min fee applies to non-zero-rate kinds (after discount). */
export function computeFee(amount: bigint, kind: FeeKind, tier: TierId = 'FREE'): bigint {
  const bps = kind === 'INTERNAL' ? FEE_CONFIG.internalTransferBps : kind === 'ESCROW' ? FEE_CONFIG.escrowTransferBps : FEE_CONFIG.cashOutBps;
  if (bps === 0 || amount <= 0n) return 0n;
  const raw = bpsOf(amount, bps);
  const withMin = raw < FEE_CONFIG.minFee ? FEE_CONFIG.minFee : raw;
  return applyDiscount(withMin, tier);
}

export interface FeeSplit { burn: bigint; holderRewards: bigint; ops: bigint }

/** Split a fee into the three buckets; remainder to OPS. burn+holderRewards+ops === fee always. */
export function splitFee(fee: bigint): FeeSplit {
  const burn = bpsOf(fee, FEE_SPLIT_BPS.BURN);
  const holderRewards = bpsOf(fee, FEE_SPLIT_BPS.HOLDER_REWARDS);
  return { burn, holderRewards, ops: fee - burn - holderRewards };
}

export interface SendQuote { amount: bigint; fee: bigint; total: bigint; recipientGets: bigint }
/** Sender pays amount + fee; recipient gets amount. */
export function quoteSend(amount: bigint, onOkxmoney: boolean, tier: TierId = 'FREE'): SendQuote {
  const fee = computeFee(amount, onOkxmoney ? 'INTERNAL' : 'ESCROW', tier);
  return { amount, fee, total: amount + fee, recipientGets: amount };
}

export interface CashOutQuoteCalc { amount: bigint; fee: bigint; netUsdc: bigint; fxRate: number; effectiveRate: number; receiveAmount: number }
/** Cash-out: fee deducted from amount; FX spread applied to the market rate. */
export function quoteCashOut(amount: bigint, marketFxRate: number, tier: TierId = 'FREE'): CashOutQuoteCalc {
  const fee = computeFee(amount, 'CASH_OUT', tier);
  const netUsdc = amount - fee;
  const effectiveRate = marketFxRate * (1 - FEE_CONFIG.offRampFxSpreadBps / 10_000);
  const receiveAmount = Math.floor((Number(netUsdc) / 1e6) * effectiveRate * 100) / 100;
  return { amount, fee, netUsdc: netUsdc < 0n ? 0n : netUsdc, fxRate: marketFxRate, effectiveRate, receiveAmount: Math.max(0, receiveAmount) };
}

export interface OnRampQuoteCalc { receiveUsdc: bigint; providerFee: bigint; okxmoneySpread: bigint; youPay: bigint }
/** Add money: user wants `receiveUsdc`; pays that + provider fee + Okxmoney spread. */
export function quoteOnRamp(receiveUsdc: bigint, providerFeeBps = 150, providerFixed = toMicro('0.30')): OnRampQuoteCalc {
  const providerFee = bpsOf(receiveUsdc, providerFeeBps) + providerFixed;
  const okxmoneySpread = bpsOf(receiveUsdc, FEE_CONFIG.onRampSpreadBps);
  return { receiveUsdc, providerFee, okxmoneySpread, youPay: receiveUsdc + providerFee + okxmoneySpread };
}

/** USDT -> USDC swap credit */
export function usdtToUsdc(amount: bigint): bigint {
  return amount - bpsOf(amount, FEE_CONFIG.swapUsdtSpreadBps);
}
