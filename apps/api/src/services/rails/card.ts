/**
 * KYC (only at the card step, or when a limit rule needs it) and the virtual Mastercard.
 * Card details are fetched from the issuer on demand and never stored.
 */
import { prisma, type Card, type CardTransaction, type Prisma } from '@okxmoney/db';
import type { AuthorizationRequest, KycPayload } from '@okxmoney/providers';
import { CARD_REVEAL_SECONDS, bpsOf, formatUsd, getTier, type TierId } from '@okxmoney/shared';
import { providers } from '../../lib/providers';
import { redis } from '../../lib/redis';
import { AppError } from '../../lib/errors';
import { emitWebhookEvent, notify, pushRealtime } from '../../lib/events';
import { audit } from '../../lib/audit';
import { collectFee, getOrCreateAccount, getUserBalance, transfer } from '../ledger';
import {
  CARD_INTERCHANGE_SHARE_BPS, decideAuthorization, defaultCardLimits, generate3dsCode, limitsFromJson, limitsToJson,
  startOfUtcDay, startOfUtcMonth, type CardLimitsValue,
} from './logic';
import { blockedCountry, pushBalance, sideEffects, usd } from './common';

type Log = { warn: (o: object, m: string) => void };

// ---------------------------------------------------------------- KYC

export async function getKyc(userId: string) {
  const [user, latest] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { kycLevel: true } }),
    prisma.kycCase.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } }),
  ]);
  return {
    level: user.kycLevel,
    status: latest ? latest.status.toLowerCase() : 'not_started',
    case: latest ? { id: latest.id, status: latest.status.toLowerCase(), level: latest.level, reason: latest.reason, createdAt: latest.createdAt.toISOString() } : null,
  };
}

export async function startKyc(userId: string) {
  const open = await prisma.kycCase.findFirst({ where: { userId, status: 'PENDING' }, orderBy: { createdAt: 'desc' } });
  if (open) return { caseId: open.id, widgetUrl: null, status: 'pending' };
  const r = await providers.kyc.startCase(userId);
  const c = await prisma.kycCase.create({ data: { userId, provider: providers.kyc.name, providerCaseId: r.caseId, status: 'PENDING' } });
  await audit({ actorId: userId, action: 'kyc.started', target: c.id });
  return { caseId: c.id, widgetUrl: r.widgetUrl, status: 'pending' };
}

export async function submitKyc(userId: string, payload: KycPayload, log?: Log) {
  if (blockedCountry(payload.country)) throw new AppError(403, 'country_blocked', 'We cannot verify residents of this country.');
  let c = await prisma.kycCase.findFirst({ where: { userId, status: 'PENDING' }, orderBy: { createdAt: 'desc' } });
  if (!c) { await startKyc(userId); c = await prisma.kycCase.findFirstOrThrow({ where: { userId, status: 'PENDING' }, orderBy: { createdAt: 'desc' } }); }
  const res = await providers.kyc.submit(c.providerCaseId, payload);
  const status = res.status === 'approved' ? 'APPROVED' : res.status === 'rejected' ? 'REJECTED' : 'PENDING';
  const before = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { kycLevel: true } });
  await prisma.$transaction(async (tx) => {
    await tx.kycCase.update({ where: { id: c!.id }, data: { status, level: res.level, reason: status === 'REJECTED' ? 'Verification was not approved' : null } });
    if (status === 'APPROVED') await tx.user.update({ where: { id: userId }, data: { kycLevel: res.level, country: payload.country.toUpperCase() } });
  });
  await audit({ actorId: userId, action: 'kyc.decision', target: c.id, before: { kycLevel: before.kycLevel }, after: { status, level: res.level } });
  // After approval the cardholder is created with the verified details (never stored by Okxmoney).
  if (status === 'APPROVED') {
    try { await ensureCardholder(userId, payload); } catch (err) { log?.warn({ err }, 'cardholder creation failed; will retry at issue'); }
  }
  return { status: status.toLowerCase(), level: status === 'APPROVED' ? res.level : before.kycLevel };
}

async function ensureCardholder(userId: string, payload?: KycPayload) {
  const existing = await prisma.cardholder.findUnique({ where: { userId } });
  if (existing) return existing;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const [first, ...rest] = (user.displayName || user.primaryHandle).split(' ');
  const kyc: KycPayload = payload ?? { firstName: first || user.primaryHandle, lastName: rest.join(' ') || '-', dob: '1990-01-01', country: user.country ?? 'US', addressLine: '-' };
  const r = await providers.card.createCardholder(userId, kyc);
  return prisma.cardholder.upsert({ where: { userId }, update: {}, create: { userId, provider: providers.card.name, providerCardholderId: r.cardholderId } });
}

// ---------------------------------------------------------------- card

export function serializeCard(c: Card, tier = 'FREE') {
  const l = limitsFromJson(c.limits, tier);
  return {
    id: c.id, network: 'mastercard', last4: c.last4, expMonth: c.expMonth, expYear: c.expYear, status: c.status.toLowerCase(),
    frozen: c.status === 'FROZEN',
    limits: { perTransaction: usd(l.perTransaction), daily: usd(l.daily), monthly: usd(l.monthly), online: l.online, inStore: l.inStore },
    tierMaxMonthly: usd(getTier(tier as TierId).monthlyCardLimit),
    appleProvisioned: c.appleProvisioned, googleProvisioned: c.googleProvisioned, createdAt: c.createdAt.toISOString(),
  };
}

async function activeCard(userId: string) {
  const holder = await prisma.cardholder.findUnique({ where: { userId }, include: { cards: { where: { status: { not: 'CANCELLED' } }, orderBy: { createdAt: 'desc' }, take: 1 } } });
  return holder?.cards[0] ?? null;
}

async function requireCard(userId: string) {
  const c = await activeCard(userId);
  if (!c) throw new AppError(404, 'no_card', 'You do not have a card yet.');
  return c;
}

export async function getCard(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { kycLevel: true, tier: true } });
  const c = await activeCard(userId);
  const spend = c ? await spendSoFar(c.id) : null;
  return {
    card: c ? serializeCard(c, user.tier) : null,
    kycLevel: user.kycLevel,
    spent: spend ? { today: usd(spend.today), month: usd(spend.month) } : null,
  };
}

export async function issueCard(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.status === 'FROZEN' || user.status === 'DELETED') throw new AppError(403, 'account_frozen', 'Your account is frozen. Contact support.');
  if (user.kycLevel === 'NONE') throw new AppError(403, 'kyc_required', 'Verify your identity to get your card. It takes about 2 minutes.');
  if (blockedCountry(user.country)) throw new AppError(403, 'country_blocked', 'Cards are not available in this country.');
  const existing = await activeCard(userId);
  if (existing) return serializeCard(existing, user.tier);
  if (providers.card.network !== 'mastercard') throw new AppError(500, 'card_network', 'Only Mastercard cards are supported.');
  const holder = await ensureCardholder(userId);
  const issued = await providers.card.issueVirtualCard(holder.providerCardholderId);
  const limits = defaultCardLimits(user.tier);
  try { await providers.card.setLimits(issued.cardId, limits); } catch { /* issuer default limits apply */ }
  const card = await prisma.card.create({
    data: { cardholderId: holder.id, providerCardId: issued.cardId, network: 'mastercard', last4: issued.last4, expMonth: issued.expMonth, expYear: issued.expYear, limits: limitsToJson(limits) as unknown as Prisma.InputJsonValue },
  });
  await audit({ actorId: userId, action: 'card.issued', target: card.id, after: { last4: card.last4 } });
  return serializeCard(card, user.tier);
}

export async function revealCard(userId: string, ip?: string) {
  const c = await requireCard(userId);
  const d = await providers.card.getCardDetails(c.providerCardId);
  await audit({ actorId: userId, action: 'card.reveal', target: c.id, ip: ip ?? null });
  return { pan: d.pan, cvv: d.cvv, expMonth: d.expMonth, expYear: d.expYear, hideAt: new Date(Date.now() + CARD_REVEAL_SECONDS * 1000).toISOString() };
}

export async function setFrozen(userId: string, frozen: boolean) {
  const c = await requireCard(userId);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { tier: true } });
  if (frozen) await providers.card.freeze(c.providerCardId); else await providers.card.unfreeze(c.providerCardId);
  const updated = await prisma.card.update({ where: { id: c.id }, data: { status: frozen ? 'FROZEN' : 'ACTIVE' } });
  await audit({ actorId: userId, action: frozen ? 'card.freeze' : 'card.unfreeze', target: c.id, before: { status: c.status }, after: { status: updated.status } });
  return serializeCard(updated, user.tier);
}

export async function updateLimits(userId: string, input: CardLimitsValue) {
  const c = await requireCard(userId);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { tier: true } });
  const max = getTier(user.tier as TierId).monthlyCardLimit;
  if (input.monthly > max) throw new AppError(400, 'limit_too_high', `Your tier allows up to ${formatUsd(max)} per month. Stake more $Okxmoney to raise it.`);
  if (input.daily > input.monthly) throw new AppError(400, 'invalid_limits', 'The daily limit cannot be higher than the monthly limit.');
  if (input.perTransaction > input.daily) throw new AppError(400, 'invalid_limits', 'The per-purchase limit cannot be higher than the daily limit.');
  await providers.card.setLimits(c.providerCardId, input);
  const before = c.limits;
  const updated = await prisma.card.update({ where: { id: c.id }, data: { limits: limitsToJson(input) as unknown as Prisma.InputJsonValue } });
  await audit({ actorId: userId, action: 'card.limits', target: c.id, before, after: limitsToJson(input) });
  return serializeCard(updated, user.tier);
}

export async function provisionWallet(userId: string, wallet: 'apple' | 'google') {
  const c = await requireCard(userId);
  if (c.status !== 'ACTIVE') throw new AppError(409, 'card_frozen', 'Unfreeze your card first.');
  const r = await providers.card.provisionWallet(c.providerCardId, wallet);
  await prisma.card.update({ where: { id: c.id }, data: wallet === 'apple' ? { appleProvisioned: true } : { googleProvisioned: true } });
  await audit({ actorId: userId, action: 'card.provision', target: c.id, after: { wallet } });
  return { wallet, payload: r.payload };
}

export function serializeCardTx(t: { id: string; merchant: string; amount: bigint; currency: string; status: string; declineReason: string | null; createdAt: Date }) {
  return { id: t.id, merchant: t.merchant, amount: usd(t.amount), currency: t.currency, status: t.status.toLowerCase(), declineReason: t.declineReason, createdAt: t.createdAt.toISOString() };
}

export async function listCardTransactions(userId: string) {
  const c = await activeCard(userId);
  if (!c) return [];
  const rows = await prisma.cardTransaction.findMany({ where: { cardId: c.id }, orderBy: { createdAt: 'desc' }, take: 100 });
  return rows.map(serializeCardTx);
}

async function spendSoFar(cardId: string, now = new Date()) {
  const [today, month] = await Promise.all([
    prisma.cardTransaction.aggregate({ where: { cardId, status: { in: ['AUTHORIZED', 'SETTLED'] }, createdAt: { gte: startOfUtcDay(now) } }, _sum: { amount: true } }),
    prisma.cardTransaction.aggregate({ where: { cardId, status: { in: ['AUTHORIZED', 'SETTLED'] }, createdAt: { gte: startOfUtcMonth(now) } }, _sum: { amount: true } }),
  ]);
  return { today: today._sum.amount ?? 0n, month: month._sum.amount ?? 0n };
}

/**
 * Real-time authorisation decision. Approve iff balance covers amount (+FX spread when not USD), card ACTIVE,
 * and within limits. On approve: USER → CARD_FUNDING (total), FX spread collected from CARD_FUNDING into the
 * fee split, and the interchange share collected from COMPANY_FLOAT (external money) into the fee split.
 */
export async function authorizeCardTransaction(auth: AuthorizationRequest, log?: Log) {
  const card = await prisma.card.findUnique({ where: { providerCardId: auth.cardId }, include: { cardholder: { include: { user: true } } } });
  if (!card) return { approved: false, reason: 'unknown_card', transactionId: null as string | null };
  const existing = await prisma.cardTransaction.findUnique({ where: { providerTxId: auth.providerAuthId } });
  if (existing) return { approved: existing.status === 'AUTHORIZED' || existing.status === 'SETTLED', reason: existing.declineReason, transactionId: existing.id };
  const user = card.cardholder.user;
  const limits = limitsFromJson(card.limits, user.tier);
  const spend = await spendSoFar(card.id);
  const balance = await getUserBalance(user.id);
  const decision = decideAuthorization({ cardStatus: card.status, userStatus: user.status, balance, amount: auth.amount, currency: auth.currency || 'USD', limits, spentToday: spend.today, spentThisMonth: spend.month });

  let txRow: CardTransaction;
  if (decision.approved) {
    try {
      txRow = await prisma.$transaction(async (tx) => {
        const userAcct = await getOrCreateAccount(tx, 'USER', { userId: user.id });
        const funding = await getOrCreateAccount(tx, 'CARD_FUNDING');
        const ltx = await transfer(tx, {
          fromAccountId: userAcct.id, toAccountId: funding.id, amount: decision.total, type: 'CARD_SPEND',
          idempotencyKey: `card:${auth.providerAuthId}`,
          metadata: { cardId: card.id, merchant: auth.merchant, amount: auth.amount.toString(), currency: auth.currency, fxFee: decision.fxFee.toString() },
        });
        if (decision.fxFee > 0n) await collectFee(tx, { fromAccountId: funding.id, fee: decision.fxFee, source: 'CARD_FX' });
        const interchange = bpsOf(auth.amount, CARD_INTERCHANGE_SHARE_BPS);
        if (interchange > 0n) {
          const flt = await getOrCreateAccount(tx, 'COMPANY_FLOAT');
          await collectFee(tx, { fromAccountId: flt.id, fee: interchange, source: 'CARD_INTERCHANGE' });
        }
        return tx.cardTransaction.create({ data: { cardId: card.id, providerTxId: auth.providerAuthId, merchant: auth.merchant, amount: decision.total, currency: auth.currency || 'USD', status: 'AUTHORIZED', ledgerTxId: ltx.id } });
      });
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== 'insufficient_funds') throw err;
      txRow = await prisma.cardTransaction.create({ data: { cardId: card.id, providerTxId: auth.providerAuthId, merchant: auth.merchant, amount: decision.total, currency: auth.currency || 'USD', status: 'DECLINED', declineReason: 'insufficient_funds' } });
    }
  } else {
    txRow = await prisma.cardTransaction.create({ data: { cardId: card.id, providerTxId: auth.providerAuthId, merchant: auth.merchant, amount: decision.total, currency: auth.currency || 'USD', status: 'DECLINED', declineReason: decision.reason } });
  }
  const approved = txRow.status === 'AUTHORIZED';
  const item = serializeCardTx(txRow);
  await sideEffects(log,
    () => emitWebhookEvent(user.id, 'card.transaction', { id: txRow.id, merchant: txRow.merchant, amount: usd(txRow.amount), currency: txRow.currency, status: txRow.status.toLowerCase(), declineReason: txRow.declineReason }, 'LIVE'),
    () => notify(user.id, 'card.transaction', approved ? `${formatUsd(txRow.amount)} at ${txRow.merchant}` : `Card declined at ${txRow.merchant}`, approved ? 'Paid with your Okxmoney card.' : declineCopy(txRow.declineReason), { cardTransactionId: txRow.id }),
    () => pushRealtime(user.id, { type: 'activity', item: { id: txRow.id, kind: 'card', title: txRow.merchant, subtitle: approved ? 'Card' : 'Card · declined', amount: `−${usd(txRow.amount)}`, status: approved ? 'completed' : 'failed', createdAt: txRow.createdAt.toISOString(), card: item } }),
    () => (approved ? pushBalance(user.id) : undefined),
  );
  return { approved, reason: txRow.declineReason, transactionId: txRow.id, transaction: item };
}

function declineCopy(reason: string | null): string {
  switch (reason) {
    case 'insufficient_funds': return 'Not enough balance. Add money and try again.';
    case 'card_frozen': return 'Your card is frozen.';
    case 'over_transaction_limit': case 'over_daily_limit': case 'over_monthly_limit': return 'This purchase is over your card limit.';
    case 'channel_disabled': return 'This kind of purchase is turned off in your card settings.';
    default: return 'The purchase was declined.';
  }
}

// ---------------------------------------------------------------- paper simulate + 3DS

const threeDsKey = (userId: string) => `card3ds:${userId}`;
const THREEDS_TTL_SEC = 300;

export interface ThreeDsCode { id: string; code: string; merchant: string; amount: string; expiresAt: string }

export async function list3dsCodes(userId: string): Promise<ThreeDsCode[]> {
  const raw = await redis.get(threeDsKey(userId));
  if (!raw) return [];
  try {
    const all = JSON.parse(raw) as ThreeDsCode[];
    const now = Date.now();
    return all.filter((c) => new Date(c.expiresAt).getTime() > now);
  } catch { return []; }
}

async function add3dsCode(userId: string, merchant: string, amount: bigint): Promise<ThreeDsCode> {
  const code: ThreeDsCode = { id: `3ds_${Date.now().toString(36)}`, code: generate3dsCode(), merchant, amount: usd(amount), expiresAt: new Date(Date.now() + THREEDS_TTL_SEC * 1000).toISOString() };
  const list = [code, ...(await list3dsCodes(userId))].slice(0, 10);
  await redis.set(threeDsKey(userId), JSON.stringify(list), 'EX', THREEDS_TTL_SEC);
  await pushRealtime(userId, { type: 'notification', notification: { type: 'card.3ds', title: `Your code for ${merchant}`, body: code.code, data: code } }).catch(() => undefined);
  return code;
}

export async function simulateCardTransaction(userId: string, input: { merchant: string; amount: bigint; currency?: string; requires3ds?: boolean }, log?: Log) {
  const c = await requireCard(userId);
  let auth: AuthorizationRequest;
  if (providers.card.simulateTransaction) auth = await providers.card.simulateTransaction(c.providerCardId, input.merchant, input.amount);
  else auth = { providerAuthId: `sim_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, cardId: c.providerCardId, merchant: input.merchant, amount: input.amount, currency: 'USD' };
  if (input.currency) auth = { ...auth, currency: input.currency.toUpperCase() };
  const threeDs = input.requires3ds ? await add3dsCode(userId, input.merchant, input.amount) : null;
  const result = await authorizeCardTransaction(auth, log);
  return { ...result, threeDs };
}

// ---------------------------------------------------------------- waitlist

export async function joinWaitlist(userId: string, kind: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  await prisma.waitlistEntry.upsert({ where: { userId_kind: { userId, kind } }, update: {}, create: { userId, kind, email: user?.email ?? null } });
  return { ok: true, kind };
}
