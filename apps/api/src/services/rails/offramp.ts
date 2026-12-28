/**
 * Cash out (USDC → local bank / mobile money) through the off-ramp router.
 * Quotes are locked server-side by quoteId for ~60s. Payouts debit USER → OFFRAMP_CLEARING and the fee
 * goes through collectFee. Failed payouts are refunded automatically.
 * Worker entry point: syncPayouts().
 */
import { prisma, type OffRampPayout } from '@okxmoney/db';
import type { Beneficiary as ProviderBeneficiary, Country, OffRampQuote, RequiredField } from '@okxmoney/providers';
import { FEE_CONFIG, formatUsd, quoteCashOut, type TierId } from '@okxmoney/shared';
import { z } from 'zod';
import { AppError } from '../../lib/errors';
import { decrypt, encrypt } from '../../lib/crypto';
import { emitWebhookEvent, notify } from '../../lib/events';
import { audit } from '../../lib/audit';
import { providers } from '../../lib/providers';
import { collectFee, getOrCreateAccount, transfer } from '../ledger';
import { checkQuoteUsable, currencyForCountry, kycSatisfies, last4Of, quoteExpiry, requiredKycForCashout } from './logic';
import { blockedCountry, isPaper, pushBalance, sideEffects, usd } from './common';
import { healthByName, offRampFor, pickOffRamp, tryPickOffRamp } from './providerAccess';

type Log = { warn: (o: object, m: string) => void };

/** Countries we'd like to support next; shown as "Coming soon" when no healthy provider serves them. */
const COMING_SOON: Country[] = [
  { code: 'IN', name: 'India', currency: 'INR', flag: '🇮🇳' },
  { code: 'BR', name: 'Brazil', currency: 'BRL', flag: '🇧🇷' },
  { code: 'PH', name: 'Philippines', currency: 'PHP', flag: '🇵🇭' },
  { code: 'MX', name: 'Mexico', currency: 'MXN', flag: '🇲🇽' },
  { code: 'PK', name: 'Pakistan', currency: 'PKR', flag: '🇵🇰' },
  { code: 'EG', name: 'Egypt', currency: 'EGP', flag: '🇪🇬' },
];

export async function listCashoutCountries() {
  let countries: Country[] = [];
  try { countries = await providers.offramp.listCountries(); } catch { countries = []; }
  const health = healthByName();
  const seen = new Set<string>();
  const out: (Country & { available: boolean; comingSoon: boolean; provider: string | null })[] = [];
  for (const c of countries) {
    if (seen.has(c.code) || blockedCountry(c.code)) continue;
    seen.add(c.code);
    const p = tryPickOffRamp(c.code);
    const h = p ? health.get(p.name) : undefined;
    const healthy = Boolean(p) && (h ? h.ok && !h.disabled : true);
    out.push({ ...c, available: healthy, comingSoon: !healthy, provider: healthy ? p!.name : null });
  }
  for (const c of COMING_SOON) if (!seen.has(c.code)) out.push({ ...c, available: false, comingSoon: true, provider: null });
  out.sort((a, b) => Number(b.available) - Number(a.available) || a.name.localeCompare(b.name));
  return out;
}

function assertCountry(country: string) {
  if (!/^[A-Z]{2}$/.test(country)) throw new AppError(400, 'invalid_country', 'Use a 2-letter country code.');
  if (blockedCountry(country)) throw new AppError(403, 'country_blocked', 'Cash-out is not available in this country.');
}

export async function listBanks(country: string) {
  assertCountry(country);
  return pickOffRamp(country).listBanks(country);
}

export async function requiredFields(country: string): Promise<RequiredField[]> {
  assertCountry(country);
  return pickOffRamp(country).getRequiredFields(country);
}

/** Country-specific Zod rules built from the provider's required fields. */
export function fieldsSchema(fields: RequiredField[]) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const f of fields) {
    let s = z.string().trim().min(1, `${f.label} is required`).max(64);
    if (f.pattern) {
      try { s = s.regex(new RegExp(f.pattern, 'u'), `${f.label} looks wrong`); } catch { /* bad pattern from provider; skip */ }
    }
    shape[f.key] = s;
  }
  return z.object(shape).strip();
}

// ---------------------------------------------------------------- beneficiaries

export function serializeBeneficiary(b: { id: string; country: string; bankId: string; bankName: string; accountName: string; last4: string; createdAt: Date }) {
  return { id: b.id, country: b.country, bankId: b.bankId, bankName: b.bankName, accountName: b.accountName, last4: b.last4, createdAt: b.createdAt.toISOString() };
}

export async function createBeneficiary(userId: string, input: { country: string; bankId: string; bankName?: string; accountName: string; fields: Record<string, string> }) {
  const country = input.country.toUpperCase();
  assertCountry(country);
  const provider = pickOffRamp(country);
  const [req, banks] = await Promise.all([provider.getRequiredFields(country), provider.listBanks(country)]);
  const bank = banks.find((b) => b.id === input.bankId);
  if (!bank) throw new AppError(400, 'invalid_bank', 'Pick a bank from the list.');
  const parsed = fieldsSchema(req).safeParse(input.fields ?? {});
  if (!parsed.success) throw new AppError(400, 'invalid_fields', parsed.error.issues[0]?.message ?? 'Check the account details.');
  const fields = parsed.data as Record<string, string>;
  const b = await prisma.beneficiary.create({
    data: { userId, country, bankId: bank.id, bankName: bank.name, accountName: input.accountName.trim(), fieldsEnc: encrypt(JSON.stringify(fields)), last4: last4Of(fields) },
  });
  await audit({ actorId: userId, action: 'beneficiary.created', target: b.id, after: { country, bank: bank.name, last4: b.last4 } }).catch(() => undefined);
  return serializeBeneficiary(b);
}

export async function listBeneficiaries(userId: string) {
  const rows = await prisma.beneficiary.findMany({ where: { userId, deletedAt: null }, orderBy: { createdAt: 'desc' } });
  return rows.map(serializeBeneficiary);
}

export async function deleteBeneficiary(userId: string, id: string) {
  const r = await prisma.beneficiary.updateMany({ where: { id, userId, deletedAt: null }, data: { deletedAt: new Date() } });
  if (r.count === 0) throw new AppError(404, 'not_found', 'Saved account not found.');
  await audit({ actorId: userId, action: 'beneficiary.deleted', target: id }).catch(() => undefined);
  return { ok: true };
}

// ---------------------------------------------------------------- quotes

/**
 * Market FX rate for quoteCashOut. Real partners quote their own rate; the bundled mock already applies
 * Okxmoney's FX spread in its quote, so back it out to avoid charging the spread twice.
 */
export function marketRateOf(provider: { mode?: string }, fxRate: number): number {
  return provider.mode === 'mock' ? fxRate / (1 - FEE_CONFIG.offRampFxSpreadBps / 10_000) : fxRate;
}

export async function createCashoutQuote(userId: string, tier: string, amount: bigint, countryRaw: string) {
  const country = countryRaw.toUpperCase();
  assertCountry(country);
  if (amount < 1_000_000n) throw new AppError(400, 'amount_too_small', 'The minimum cash-out is $1.00.');
  const provider = pickOffRamp(country);
  const currency = currencyForCountry(country);
  const pq = await provider.getQuote(amount, country, currency);
  const calc = quoteCashOut(amount, marketRateOf(provider, pq.fxRate), (tier as TierId) ?? 'FREE');
  if (calc.netUsdc <= 0n) throw new AppError(400, 'amount_too_small', 'That amount is too small after fees.');
  const expiresAt = quoteExpiry();
  const q = await prisma.offRampQuote.create({
    data: {
      userId, provider: provider.name, amountUsdc: amount, feeUsdc: calc.fee, fxRate: calc.effectiveRate, receiveAmount: calc.receiveAmount,
      receiveCurrency: pq.receiveCurrency || currency, country, etaMinutes: pq.etaMinutes ?? 30, expiresAt,
    },
  });
  const needKyc = requiredKycForCashout(amount);
  return {
    quoteId: q.id,
    amount: usd(amount),
    fee: usd(calc.fee),
    netAmount: usd(calc.netUsdc),
    fxRate: calc.effectiveRate,
    marketRate: calc.fxRate,
    receiveAmount: calc.receiveAmount.toFixed(2),
    receiveCurrency: q.receiveCurrency,
    etaMinutes: q.etaMinutes,
    expiresAt: expiresAt.toISOString(),
    provider: provider.name,
    kycRequired: needKyc,
  };
}

// ---------------------------------------------------------------- payouts

export function serializePayout(p: OffRampPayout & { beneficiary?: { bankName: string; last4: string; accountName: string } | null }) {
  return {
    id: p.id, status: p.status.toLowerCase(), amount: usd(p.amountUsdc), fee: usd(p.feeUsdc), fxRate: p.fxRate,
    receiveAmount: p.receiveAmount.toFixed(2), receiveCurrency: p.receiveCurrency, country: p.country, provider: p.provider,
    failureReason: p.failureReason,
    beneficiary: p.beneficiary ? { bankName: p.beneficiary.bankName, last4: p.beneficiary.last4, accountName: p.beneficiary.accountName } : null,
    createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(),
  };
}

export async function createPayout(user: { id: string }, quoteId: string, beneficiaryId: string, log?: Log) {
  const dbUser = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { id: true, kycLevel: true, status: true, country: true } });
  if (dbUser.status === 'FROZEN' || dbUser.status === 'DELETED') throw new AppError(403, 'account_frozen', 'Your account is frozen. Contact support.');
  const quote = await prisma.offRampQuote.findUnique({ where: { id: quoteId } });
  const check = checkQuoteUsable(quote, user.id);
  if (!check.ok) throw new AppError(check.status, check.code, check.message);
  const q = quote!;
  if (blockedCountry(q.country) || blockedCountry(dbUser.country)) throw new AppError(403, 'country_blocked', 'Cash-out is not available in this country.');
  const needKyc = requiredKycForCashout(q.amountUsdc);
  if (!kycSatisfies(dbUser.kycLevel, needKyc)) {
    throw new AppError(403, 'kyc_required', needKyc === 'FULL' ? 'Verify your identity to cash out more than $1,000.' : 'Verify your identity to cash out.');
  }
  const ben = await prisma.beneficiary.findFirst({ where: { id: beneficiaryId, userId: user.id, deletedAt: null } });
  if (!ben) throw new AppError(404, 'beneficiary_not_found', 'Saved account not found.');
  if (ben.country !== q.country) throw new AppError(400, 'country_mismatch', 'This account is in a different country than the quote.');

  const payout = await prisma.$transaction(async (tx) => {
    const used = await tx.offRampQuote.updateMany({ where: { id: q.id, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
    if (used.count === 0) throw new AppError(409, 'quote_used', 'That quote was already used or expired. Get a new quote.');
    const userAcct = await getOrCreateAccount(tx, 'USER', { userId: user.id });
    const clearing = await getOrCreateAccount(tx, 'OFFRAMP_CLEARING');
    const p = await tx.offRampPayout.create({
      data: {
        userId: user.id, provider: q.provider, quoteId: q.id, beneficiaryId: ben.id, amountUsdc: q.amountUsdc, feeUsdc: q.feeUsdc,
        fxRate: q.fxRate, receiveAmount: q.receiveAmount, receiveCurrency: q.receiveCurrency, country: q.country, status: 'PROCESSING',
      },
    });
    const ltx = await transfer(tx, {
      fromAccountId: userAcct.id, toAccountId: clearing.id, amount: q.amountUsdc, type: 'CASHOUT',
      idempotencyKey: `cashout:${p.id}`, metadata: { payoutId: p.id, quoteId: q.id, country: q.country, fee: q.feeUsdc.toString() },
    });
    if (q.feeUsdc > 0n) await collectFee(tx, { fromAccountId: clearing.id, fee: q.feeUsdc, source: 'CASH_OUT' });
    return tx.offRampPayout.update({ where: { id: p.id }, data: { ledgerTxId: ltx.id }, include: { beneficiary: true } });
  });
  await audit({ actorId: user.id, action: 'cashout.created', target: payout.id, after: { amount: usd(payout.amountUsdc), country: payout.country } }).catch(() => undefined);
  await pushBalance(user.id);

  // Submit to the provider outside the DB transaction.
  await submitPayout(payout.id, log);
  const fresh = await prisma.offRampPayout.findUniqueOrThrow({ where: { id: payout.id }, include: { beneficiary: true } });
  return serializePayout(fresh);
}

/** Send a PROCESSING payout (without providerPayoutId) to the provider. Failures refund automatically. */
export async function submitPayout(payoutId: string, log?: Log) {
  const p = await prisma.offRampPayout.findUniqueOrThrow({ where: { id: payoutId }, include: { beneficiary: true } });
  if (p.status !== 'PROCESSING' || p.providerPayoutId) return;
  if (!p.beneficiary) { await failPayout(p.id, 'Saved account missing', log); return; }
  let fields: Record<string, string> = {};
  try { fields = JSON.parse(decrypt(p.beneficiary.fieldsEnc)); } catch { await failPayout(p.id, 'Saved account could not be read', log); return; }
  const providerBen: ProviderBeneficiary = { country: p.beneficiary.country, bankId: p.beneficiary.bankId, bankName: p.beneficiary.bankName, accountName: p.beneficiary.accountName, fields };
  const quote: OffRampQuote = {
    id: p.quoteId, provider: p.provider, amountUsdc: p.amountUsdc - p.feeUsdc, feeUsdc: p.feeUsdc, fxRate: p.fxRate,
    receiveAmount: p.receiveAmount, receiveCurrency: p.receiveCurrency, etaMinutes: 30, expiresAt: new Date(Date.now() + 60_000),
  };
  try {
    const provider = offRampFor(p.provider, p.country);
    const r = await provider.createPayout(quote, providerBen);
    if (r.status === 'failed') { await prisma.offRampPayout.update({ where: { id: p.id }, data: { providerPayoutId: r.providerPayoutId } }); await failPayout(p.id, 'The bank partner rejected the payout', log); return; }
    await prisma.offRampPayout.update({ where: { id: p.id }, data: { providerPayoutId: r.providerPayoutId, status: r.status === 'sent' ? 'SENT' : 'PROCESSING' } });
    await announce(p.id, log);
  } catch (err) {
    log?.warn({ err, payoutId: p.id }, 'createPayout failed');
    await failPayout(p.id, err instanceof Error ? err.message.slice(0, 200) : 'Payout failed', log);
  }
}

/**
 * Mark a payout failed and refund the full amount (including fee) to the user's balance, exactly once.
 * The fee already went to the fee split, so the refund is funded from OFFRAMP_CLEARING (allowNegative).
 */
export async function failPayout(payoutId: string, reason: string, log?: Log): Promise<boolean> {
  const refunded = await prisma.$transaction(async (tx) => {
    const claim = await tx.offRampPayout.updateMany({ where: { id: payoutId, status: { in: ['PROCESSING', 'FAILED', 'SENT'] } }, data: { status: 'FAILED', failureReason: reason } });
    if (claim.count === 0) return null;
    const p = await tx.offRampPayout.findUniqueOrThrow({ where: { id: payoutId } });
    const clearing = await getOrCreateAccount(tx, 'OFFRAMP_CLEARING');
    const userAcct = await getOrCreateAccount(tx, 'USER', { userId: p.userId });
    await transfer(tx, {
      fromAccountId: clearing.id, toAccountId: userAcct.id, amount: p.amountUsdc, type: 'CASHOUT_REFUND',
      idempotencyKey: `cashout-refund:${p.id}`, metadata: { payoutId: p.id, reason },
    });
    return tx.offRampPayout.update({ where: { id: p.id }, data: { status: 'REFUNDED' } });
  });
  if (!refunded) return false;
  await sideEffects(log,
    () => notify(refunded.userId, 'cashout.updated', 'Cash-out refunded', `${formatUsd(refunded.amountUsdc)} is back in your balance.`, { payoutId: refunded.id, status: 'refunded' }),
    () => emitWebhookEvent(refunded.userId, 'cashout.updated', { id: refunded.id, status: 'refunded', amount: usd(refunded.amountUsdc), reason }, 'LIVE'),
    () => audit({ action: 'cashout.refunded', target: refunded.id, reason, after: { amount: usd(refunded.amountUsdc) } }),
    () => pushBalance(refunded.userId),
  );
  return true;
}

async function announce(payoutId: string, log?: Log) {
  const p = await prisma.offRampPayout.findUniqueOrThrow({ where: { id: payoutId } });
  const status = p.status.toLowerCase();
  await sideEffects(log,
    () => emitWebhookEvent(p.userId, 'cashout.updated', { id: p.id, status, amount: usd(p.amountUsdc), receiveAmount: p.receiveAmount.toFixed(2), receiveCurrency: p.receiveCurrency }, 'LIVE'),
    () => (p.status === 'SENT'
      ? notify(p.userId, 'cashout.updated', 'Cash-out sent', `${p.receiveAmount.toFixed(2)} ${p.receiveCurrency} is on its way to your bank.`, { payoutId: p.id, status })
      : undefined),
  );
}

export async function listPayouts(userId: string) {
  const rows = await prisma.offRampPayout.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50, include: { beneficiary: true } });
  return rows.map(serializePayout);
}

/** Paper fallback: mock payouts settle PROCESSING → SENT after ~20s. */
const PAPER_SETTLE_MS = 20_000;

/** Poll providers for PROCESSING payouts; submit any that never reached the provider. */
export async function syncPayouts(log?: Log): Promise<{ checked: number; sent: number; failed: number }> {
  const rows = await prisma.offRampPayout.findMany({ where: { status: 'PROCESSING' }, orderBy: { createdAt: 'asc' }, take: 100 });
  let sent = 0;
  let failed = 0;
  for (const p of rows) {
    try {
      if (!p.providerPayoutId) {
        if (Date.now() - p.createdAt.getTime() > 30_000) await submitPayout(p.id, log);
        continue;
      }
      let status: 'processing' | 'sent' | 'failed' = 'processing';
      try { status = await offRampFor(p.provider, p.country).getStatus(p.providerPayoutId); } catch (err) { log?.warn({ err, payoutId: p.id }, 'payout status check failed'); }
      if (status === 'processing' && isPaper() && Date.now() - p.createdAt.getTime() >= PAPER_SETTLE_MS) status = 'sent';
      if (status === 'sent') {
        const r = await prisma.offRampPayout.updateMany({ where: { id: p.id, status: 'PROCESSING' }, data: { status: 'SENT' } });
        if (r.count) { sent++; await announce(p.id, log); }
      } else if (status === 'failed') {
        if (await failPayout(p.id, 'The bank partner could not complete the payout', log)) failed++;
      }
    } catch (err) {
      log?.warn({ err, payoutId: p.id }, 'sync payout failed');
    }
  }
  return { checked: rows.length, sent, failed };
}

/** Admin: retry a payout that is stuck PROCESSING or FAILED (not yet refunded). */
export async function retryPayout(payoutId: string, log?: Log) {
  const p = await prisma.offRampPayout.findUnique({ where: { id: payoutId } });
  if (!p) throw new AppError(404, 'not_found', 'Payout not found.');
  if (p.status === 'REFUNDED') throw new AppError(409, 'already_refunded', 'This payout was refunded; the user must start a new cash-out.');
  if (p.status === 'SENT') throw new AppError(409, 'already_sent', 'This payout was already sent.');
  if (p.status === 'FAILED') await prisma.offRampPayout.update({ where: { id: p.id }, data: { status: 'PROCESSING', providerPayoutId: null, failureReason: null } });
  if (!p.providerPayoutId || p.status === 'FAILED') await submitPayout(p.id, log);
  else await syncPayouts(log);
  return prisma.offRampPayout.findUniqueOrThrow({ where: { id: p.id }, include: { beneficiary: true } });
}
