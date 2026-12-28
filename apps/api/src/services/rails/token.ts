/**
 * $Okxmoney: burn tracker data, off-chain staking, holder rewards, buy-back + burn, public fee calculator.
 * Worker entry points: runBuyback(force?), distributeHolderRewards().
 * The app works 100% without the token.
 */
import { prisma } from '@okxmoney/db';
import { BUYBACK_THRESHOLD_USD, FEE_CONFIG, TIERS, getTier, quoteCashOut, quoteOnRamp, quoteSend, toMicro, type TierId, FEE_SPLIT_BPS } from '@okxmoney/shared';
import { env } from '../../env';
import { providers } from '../../lib/providers';
import { AppError } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { getOrCreateAccount, transfer } from '../ledger';
import { computeRewardShares, currencyForCountry, dailySeries, nextTier, shouldRunBuyback, tierIdForStake, DAILY_MS } from './logic';
import { pushBalance, usd } from './common';
import { tryPickOffRamp } from './providerAccess';
import { marketRateOf } from './offramp';

type Log = { warn: (o: object, m: string) => void; info?: (o: object, m: string) => void };

function threshold(): bigint {
  const raw = String((env as { BUYBACK_THRESHOLD_USD?: string }).BUYBACK_THRESHOLD_USD ?? BUYBACK_THRESHOLD_USD);
  try { return toMicro(raw); } catch { return toMicro(BUYBACK_THRESHOLD_USD); }
}

function serializeBurn(b: { id: string; usdSpent: bigint; tokensBurned: bigint; price: number; buyTxHash: string; burnTxHash: string; chain: string; createdAt: Date }) {
  return { id: b.id, usdSpent: usd(b.usdSpent), tokensBurned: b.tokensBurned.toString(), price: b.price, buyTxHash: b.buyTxHash, burnTxHash: b.burnTxHash, chain: b.chain, createdAt: b.createdAt.toISOString() };
}

export function serializeTiers() {
  return TIERS.map((t) => ({ id: t.id, name: t.name, minStake: t.minStake, feeDiscountPct: t.feeDiscountBps / 100, monthlySendLimit: usd(t.monthlySendLimit), monthlyCardLimit: usd(t.monthlyCardLimit), rewardWeight: t.rewardWeight }));
}

/** Public burn + token data (also used by GET /v1/burn). */
export async function burnOverview() {
  const since = new Date(Date.now() - 30 * DAILY_MS);
  // Paper-mode burns are simulated and the token is real, so none are public while the app runs on test money.
  const shown = providers.token.address && !providers.paperMode ? { chain: 'xlayer' } : { id: { in: [] as string[] } };
  const [agg, burns, recent, rewards, reserve] = await Promise.all([
    prisma.burnRecord.aggregate({ where: shown, _sum: { usdSpent: true, tokensBurned: true }, _count: true }),
    prisma.burnRecord.findMany({ where: shown, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.burnRecord.findMany({ where: { ...shown, createdAt: { gte: since } }, select: { createdAt: true, usdSpent: true, tokensBurned: true } }),
    prisma.rewardDistribution.aggregate({ _sum: { total: true } }),
    prisma.ledgerAccount.findFirst({ where: { type: 'BURN_RESERVE', mode: 'LIVE', userId: null }, select: { balance: true } }),
  ]);
  let circulating: string | null = null;
  try { circulating = (await providers.token.circulatingSupply()).toString(); } catch { circulating = null; }
  const daily30 = dailySeries(recent, 30, (r) => ({ burned: r.tokensBurned, usd: r.usdSpent }));
  const fmt = (s: typeof daily30) => s.map((d) => ({ date: d.date, burned: d.burned.toString(), usd: usd(d.usd) }));
  const today = daily30[daily30.length - 1]!;
  return {
    tokenAddress: providers.token.address ?? null,
    chain: providers.token.chain,
    live: Boolean(providers.token.address),
    burnsActive: !providers.paperMode && providers.features.buyback,
    totalBurned: (agg._sum.tokensBurned ?? 0n).toString(),
    totalUsdSpent: usd(agg._sum.usdSpent ?? 0n),
    burnCount: agg._count,
    holderRewardsPaid: usd(rewards._sum.total ?? 0n),
    circulatingSupply: circulating,
    burnReserve: usd(reserve?.balance ?? 0n),
    buybackThreshold: usd(threshold()),
    today: { burned: today.burned.toString(), usd: usd(today.usd) },
    burns: burns.map(serializeBurn),
    daily: fmt(daily30),
    daily7: fmt(daily30.slice(-7)),
    feeSplit: { burnPct: FEE_SPLIT_BPS.BURN / 100, holderRewardsPct: FEE_SPLIT_BPS.HOLDER_REWARDS / 100, opsPct: FEE_SPLIT_BPS.OPS / 100 },
    tiers: serializeTiers(),
  };
}

async function positionOf(userId: string) {
  return prisma.stakePosition.findFirst({ where: { userId }, orderBy: { createdAt: 'asc' } });
}

export async function tokenOverview(userId?: string) {
  const base = await burnOverview();
  if (!userId) return base;
  const [pos, user] = await Promise.all([positionOf(userId), prisma.user.findUnique({ where: { id: userId }, select: { tier: true } })]);
  const stake = pos?.amount ?? 0n;
  return {
    ...base,
    myStake: stake.toString(),
    myTier: user?.tier ?? 'FREE',
    nextTier: nextTier(stake),
    rewardsPending: usd(pos?.rewardsPending ?? 0n),
    rewardsClaimed: usd(pos?.rewardsClaimed ?? 0n),
  };
}

async function applyStake(userId: string, delta: bigint) {
  const result = await prisma.$transaction(async (tx) => {
    const pos = await tx.stakePosition.findFirst({ where: { userId }, orderBy: { createdAt: 'asc' } });
    const current = pos?.amount ?? 0n;
    const next = current + delta;
    if (next < 0n) throw new AppError(400, 'insufficient_stake', 'You cannot unstake more than you have staked.');
    const tier = tierIdForStake(next);
    const before = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { tier: true } });
    const saved = pos
      ? await tx.stakePosition.update({ where: { id: pos.id }, data: { amount: next, tier, unstakedAt: next === 0n ? new Date() : null } })
      : await tx.stakePosition.create({ data: { userId, amount: next, tier } });
    await tx.user.update({ where: { id: userId }, data: { tier } });
    return { saved, beforeTier: before.tier, tier };
  });
  await audit({ actorId: userId, action: delta >= 0n ? 'token.stake' : 'token.unstake', target: result.saved.id, before: { tier: result.beforeTier }, after: { amount: result.saved.amount.toString(), tier: result.tier } });
  return { staked: result.saved.amount.toString(), tier: result.tier, previousTier: result.beforeTier, nextTier: nextTier(result.saved.amount), rewardsPending: usd(result.saved.rewardsPending) };
}

/**
 * Off-chain staking accounting (paper mode, or until the TokenGateway is wired for real staking).
 * In live mode with a token contract, a real on-chain balance check would gate this.
 */
export async function stake(userId: string, tokens: bigint) {
  if (!providers.paperMode) throw new AppError(503, 'feature_unavailable', 'Staking is not available yet.');
  if (tokens <= 0n) throw new AppError(400, 'invalid_amount', 'Enter a whole number of tokens.');
  return applyStake(userId, tokens);
}

export async function unstake(userId: string, tokens: bigint) {
  if (tokens <= 0n) throw new AppError(400, 'invalid_amount', 'Enter a whole number of tokens.');
  return applyStake(userId, -tokens);
}

/** Move pending holder rewards HOLDER_REWARDS → USER. */
export async function claimRewards(userId: string) {
  const out = await prisma.$transaction(async (tx) => {
    const pos = await tx.stakePosition.findFirst({ where: { userId }, orderBy: { createdAt: 'asc' } });
    if (!pos || pos.rewardsPending <= 0n) throw new AppError(400, 'nothing_to_claim', 'No rewards to claim yet.');
    const amount = pos.rewardsPending;
    const claimed = await tx.stakePosition.updateMany({ where: { id: pos.id, rewardsPending: amount }, data: { rewardsPending: 0n, rewardsClaimed: { increment: amount } } });
    if (claimed.count === 0) throw new AppError(409, 'claim_in_progress', 'A claim is already in progress.');
    const src = await getOrCreateAccount(tx, 'HOLDER_REWARDS');
    const dst = await getOrCreateAccount(tx, 'USER', { userId });
    await transfer(tx, { fromAccountId: src.id, toAccountId: dst.id, amount, type: 'HOLDER_REWARD', idempotencyKey: `reward-claim:${pos.id}:${pos.rewardsClaimed + amount}`, metadata: { stakePositionId: pos.id } });
    return amount;
  });
  await audit({ actorId: userId, action: 'token.rewards.claim', after: { amount: usd(out) } });
  await pushBalance(userId);
  return { claimed: usd(out) };
}

/**
 * Weekly: distribute the unallocated HOLDER_REWARDS balance pro-rata by stake × tier weight into rewardsPending.
 * Unallocated = account balance − already-pending rewards, so claims stay fully funded.
 */
export async function distributeHolderRewards(opts: { force?: boolean; log?: Log } = {}) {
  const last = await prisma.rewardDistribution.findFirst({ orderBy: { createdAt: 'desc' } });
  if (!opts.force && last && Date.now() - last.createdAt.getTime() < 6.5 * DAILY_MS) return { distributed: '0.00', stakers: 0, skipped: 'not_due' as const };
  const result = await prisma.$transaction(async (tx) => {
    const acct = await getOrCreateAccount(tx, 'HOLDER_REWARDS');
    const positions = await tx.stakePosition.findMany({ where: { amount: { gt: 0n } } });
    const pendingAgg = await tx.stakePosition.aggregate({ _sum: { rewardsPending: true } });
    const available = acct.balance - (pendingAgg._sum.rewardsPending ?? 0n);
    const shares = computeRewardShares(available, positions.map((p) => ({ id: p.id, amount: p.amount, tier: p.tier })));
    let total = 0n;
    for (const [id, share] of shares) {
      await tx.stakePosition.update({ where: { id }, data: { rewardsPending: { increment: share } } });
      total += share;
    }
    if (total > 0n) await tx.rewardDistribution.create({ data: { total, stakers: shares.size } });
    return { total, stakers: shares.size };
  });
  opts.log?.info?.({ total: result.total.toString(), stakers: result.stakers }, 'holder rewards distributed');
  return { distributed: usd(result.total), stakers: result.stakers };
}

/**
 * Buy back and burn when BURN_RESERVE ≥ threshold (default $100), once a day when anything is there, or when forced.
 * The reserve is moved BURN_RESERVE → COMPANY_FLOAT first (funds leave the books to buy $Okxmoney on X Layer), so two
 * concurrent runs cannot spend the same money; a failed buy reverses the move.
 */
export async function runBuyback(force = false, log?: Log) {
  const [acct, lastBurn] = await Promise.all([
    prisma.ledgerAccount.findFirst({ where: { type: 'BURN_RESERVE', mode: 'LIVE', userId: null } }),
    prisma.burnRecord.findFirst({ orderBy: { createdAt: 'desc' } }),
  ]);
  const reserve = acct?.balance ?? 0n;
  // Mainnet: off until BUYBACK_ENABLED=true and the token is live; the reserve keeps accumulating meanwhile.
  if (!providers.features.buyback) return { ran: false, reason: 'disabled', reserve: usd(reserve) };
  const check = shouldRunBuyback({ reserve, threshold: threshold(), lastBurnAt: lastBurn?.createdAt ?? null, force });
  if (!check.run) return { ran: false, reason: check.reason, reserve: usd(reserve) };

  const moveKey = `buyback:${Date.now()}`;
  await prisma.$transaction(async (tx) => {
    const src = await getOrCreateAccount(tx, 'BURN_RESERVE');
    const dst = await getOrCreateAccount(tx, 'COMPANY_FLOAT');
    await transfer(tx, { fromAccountId: src.id, toAccountId: dst.id, amount: reserve, type: 'BUYBACK', idempotencyKey: moveKey, metadata: { purpose: 'buyback_and_burn', venue: 'xlayer', burnChain: 'xlayer', reason: check.reason } });
  });

  let buy: Awaited<ReturnType<typeof providers.buyback.buy>>;
  try {
    buy = await providers.buyback.buy(reserve);
  } catch (err) {
    log?.warn({ err }, 'buyback failed; reversing reserve move');
    await prisma.$transaction(async (tx) => {
      const src = await getOrCreateAccount(tx, 'COMPANY_FLOAT');
      const dst = await getOrCreateAccount(tx, 'BURN_RESERVE');
      await transfer(tx, { fromAccountId: src.id, toAccountId: dst.id, amount: reserve, type: 'BUYBACK_REVERSAL', idempotencyKey: `${moveKey}:reversal`, metadata: { reason: err instanceof Error ? err.message.slice(0, 200) : 'buy failed' } });
    });
    throw err;
  }
  // The USDC is spent from here on: never reverse. A failed burn is recorded and retried by ops.
  let burn: { txHash: string };
  try {
    burn = await providers.buyback.burn(buy.tokensBought);
  } catch (err) {
    log?.warn({ err, tokens: buy.tokensBought.toString() }, 'BURN FAILED after a successful buy; tokens are held for a manual burn');
    burn = { txHash: 'burn-pending' };
  }
  {
    const rec = await prisma.burnRecord.create({ data: { usdSpent: reserve, tokensBurned: buy.tokensBought, price: buy.price, buyTxHash: buy.txHash, burnTxHash: burn.txHash, chain: 'xlayer' } });
    await audit({ action: 'token.buyback', target: rec.id, after: { usdSpent: usd(reserve), tokensBurned: buy.tokensBought.toString(), price: buy.price, reason: check.reason } });
    log?.info?.({ usd: usd(reserve), tokens: buy.tokensBought.toString() }, 'buyback + burn done');
    return { ran: true, reason: check.reason, burn: serializeBurn(rec) };
  }
}

// ---------------------------------------------------------------- public fee calculator

export async function feeQuote(amount: bigint, mode: 'send_new' | 'send' | 'cashout' | 'add', country?: string, tier: TierId = 'FREE') {
  if (mode === 'send' || mode === 'send_new') {
    const q = quoteSend(amount, mode === 'send', tier);
    return { mode, amount: usd(q.amount), fee: usd(q.fee), total: usd(q.total), recipientGets: usd(q.recipientGets), feePct: mode === 'send' ? 0 : FEE_CONFIG.escrowTransferBps / 100, minFee: usd(FEE_CONFIG.minFee) };
  }
  if (mode === 'add') {
    const q = quoteOnRamp(amount);
    return { mode, amount: usd(amount), youGet: usd(q.receiveUsdc), providerFee: usd(q.providerFee), okxmoneySpread: usd(q.okxmoneySpread), youPay: usd(q.youPay), spreadPct: FEE_CONFIG.onRampSpreadBps / 100 };
  }
  const c = (country ?? 'US').toUpperCase();
  const currency = currencyForCountry(c);
  let marketRate = 1;
  const p = tryPickOffRamp(c);
  if (p) {
    try { marketRate = marketRateOf(p, (await p.getQuote(amount, c, currency)).fxRate); } catch { /* fall back to 1 */ }
  }
  const q = quoteCashOut(amount, marketRate, tier);
  return {
    mode, country: c, amount: usd(amount), fee: usd(q.fee), netAmount: usd(q.netUsdc), marketRate: q.fxRate, fxRate: q.effectiveRate,
    receiveAmount: q.receiveAmount.toFixed(2), receiveCurrency: currency, feePct: FEE_CONFIG.cashOutBps / 100, fxSpreadPct: FEE_CONFIG.offRampFxSpreadBps / 100,
    tierDiscountPct: getTier(tier).feeDiscountBps / 100,
  };
}
