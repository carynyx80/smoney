/** Add money (fiat → USDC) through the on-ramp router. */
import { prisma } from '@okxmoney/db';
import type { OnRampEvent, OnRampMethod, OnRampQuote } from '@okxmoney/providers';
import { formatUsd, quoteOnRamp } from '@okxmoney/shared';
import { AppError } from '../../lib/errors';
import { emitWebhookEvent, notify } from '../../lib/events';
import { audit } from '../../lib/audit';
import { collectFee, getOrCreateAccount, transfer } from '../ledger';
import { currencyForCountry } from './logic';
import { blockedCountry, isPaper, pushBalance, sideEffects, usd } from './common';
import { onRampByName, pickOnRamp } from './providerAccess';

const QUOTE_TTL_MS = 5 * 60 * 1000;

export async function createOnRampQuote(userId: string, amountUsdc: bigint, method: OnRampMethod, country: string) {
  if (blockedCountry(country)) throw new AppError(403, 'country_blocked', 'Adding money is not available in this country.');
  if (amountUsdc < 1_000_000n) throw new AppError(400, 'amount_too_small', 'The minimum is $1.00.');
  if (amountUsdc > 10_000_000_000n) throw new AppError(400, 'amount_too_large', 'The maximum is $10,000 per top-up.');
  const provider = pickOnRamp(country, method);
  const currency = currencyForCountry(country);
  const pq = await provider.getQuote(amountUsdc, currency, method, country);
  // Okxmoney spread is always computed by the shared fee function; provider fee is passed through.
  const calc = quoteOnRamp(amountUsdc);
  const providerFee = pq.providerFee ?? calc.providerFee;
  const okxmoneySpread = calc.okxmoneySpread;
  const youPayFiat = typeof pq.youPayFiat === 'number' && pq.youPayFiat > 0 ? pq.youPayFiat : Number(amountUsdc + providerFee + okxmoneySpread) / 1e6;
  const fiatCurrency = pq.fiatCurrency ?? currency;
  const order = await prisma.onRampOrder.create({
    data: { userId, provider: provider.name, method, amountUsdc, youPayFiat, fiatCurrency, providerFee, okxmoneySpread, status: 'QUOTED' },
  });
  const expiresAt = pq.expiresAt ?? new Date(Date.now() + QUOTE_TTL_MS);
  return {
    quoteId: order.id,
    provider: provider.name,
    method,
    country,
    amount: usd(amountUsdc),
    youGet: usd(amountUsdc),
    youPay: youPayFiat.toFixed(2),
    youPayCurrency: fiatCurrency,
    providerFee: usd(providerFee),
    okxmoneySpread: usd(okxmoneySpread),
    totalFees: usd(providerFee + okxmoneySpread),
    summary: `You pay ${fiatCurrency === 'USD' ? '$' : ''}${youPayFiat.toFixed(2)}${fiatCurrency === 'USD' ? '' : ' ' + fiatCurrency}, you get ${formatUsd(amountUsdc)}`,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function createOnRampOrder(userId: string, quoteId: string, log?: { warn: (o: object, m: string) => void }) {
  const order = await prisma.onRampOrder.findUnique({ where: { id: quoteId } });
  if (!order || order.userId !== userId) throw new AppError(404, 'quote_not_found', 'That quote does not exist.');
  if (order.status === 'COMPLETED') return { orderId: order.id, hostedUrl: null, status: 'completed' as const };
  if (order.status !== 'QUOTED') return { orderId: order.id, hostedUrl: null, status: order.status.toLowerCase() };
  if (Date.now() - order.createdAt.getTime() > QUOTE_TTL_MS) throw new AppError(410, 'quote_expired', 'That quote expired. Get a new quote.');

  const provider = onRampByName(order.provider) ?? pickOnRamp('US', order.method as OnRampMethod);
  const quote: OnRampQuote = {
    id: order.id, provider: order.provider, amountUsdc: order.amountUsdc, youPayFiat: order.youPayFiat, fiatCurrency: order.fiatCurrency,
    providerFee: order.providerFee, okxmoneySpread: order.okxmoneySpread, method: order.method as OnRampMethod, expiresAt: new Date(order.createdAt.getTime() + QUOTE_TTL_MS),
  };
  const session = await provider.createSession(userId, quote);
  const moved = await prisma.onRampOrder.updateMany({ where: { id: order.id, status: 'QUOTED' }, data: { status: 'PENDING', providerOrderId: session.providerOrderId } });
  if (moved.count === 0) throw new AppError(409, 'order_in_progress', 'This order is already in progress.');

  if (isPaper()) {
    // Paper mode: the mock on-ramp succeeds instantly.
    await creditOnRampOrder(order.id, `paper_${order.id}`, log);
    return { orderId: order.id, hostedUrl: null, widgetToken: null, status: 'completed' as const };
  }
  return { orderId: order.id, hostedUrl: session.hostedUrl, widgetToken: session.widgetToken, status: 'pending' as const };
}

/**
 * Credit an on-ramp order exactly once (idempotent on providerEventId and the ledger idempotency key).
 * ONRAMP_CLEARING → USER for the USDC amount; the Okxmoney spread is collected from clearing into the fee split.
 */
export async function creditOnRampOrder(orderId: string, providerEventId: string, log?: { warn: (o: object, m: string) => void }): Promise<boolean> {
  const done = await prisma.$transaction(async (tx) => {
    const claimed = await tx.onRampOrder.updateMany({
      where: { id: orderId, status: { in: ['QUOTED', 'PENDING'] }, providerEventId: null },
      data: { status: 'COMPLETED', providerEventId },
    });
    if (claimed.count === 0) return null;
    const order = await tx.onRampOrder.findUniqueOrThrow({ where: { id: orderId } });
    const clearing = await getOrCreateAccount(tx, 'ONRAMP_CLEARING');
    const user = await getOrCreateAccount(tx, 'USER', { userId: order.userId });
    const ltx = await transfer(tx, {
      fromAccountId: clearing.id, toAccountId: user.id, amount: order.amountUsdc, type: 'ONRAMP',
      idempotencyKey: `onramp:${order.id}`,
      metadata: { orderId: order.id, provider: order.provider, method: order.method, providerEventId },
    });
    if (order.okxmoneySpread > 0n) await collectFee(tx, { fromAccountId: clearing.id, fee: order.okxmoneySpread, source: 'ONRAMP_SPREAD' });
    await tx.onRampOrder.update({ where: { id: order.id }, data: { ledgerTxId: ltx.id } });
    return order;
  });
  if (!done) return false;
  const amount = done.amountUsdc;
  await sideEffects(log,
    () => notify(done.userId, 'deposit.credited', `${formatUsd(amount)} added`, 'Your balance is ready to use.', { orderId: done.id, amount: usd(amount) }),
    () => emitWebhookEvent(done.userId, 'deposit.credited', { id: done.id, source: 'onramp', method: done.method, amount: usd(amount), currency: 'USDC' }, 'LIVE'),
    () => audit({ actorId: done.userId, action: 'onramp.credited', target: done.id, after: { amount: usd(amount), provider: done.provider } }),
    () => pushBalance(done.userId),
  );
  return true;
}

export async function failOnRampOrder(orderId: string, providerEventId: string) {
  await prisma.onRampOrder.updateMany({ where: { id: orderId, status: { in: ['QUOTED', 'PENDING'] } }, data: { status: 'FAILED', providerEventId } });
}

/** Provider webhook → normalised events → credit/fail. */
export async function handleOnRampWebhook(providerName: string, rawBody: string, headers: Record<string, string | undefined>, log?: { warn: (o: object, m: string) => void }) {
  const provider = onRampByName(providerName);
  if (!provider) throw new AppError(404, 'unknown_provider', 'Unknown provider.');
  let events: OnRampEvent[];
  try { events = await provider.handleWebhook(rawBody, headers); } catch (err) {
    throw new AppError(400, 'invalid_signature', err instanceof Error ? err.message : 'Webhook verification failed.');
  }
  let credited = 0;
  for (const ev of events) {
    const order = await prisma.onRampOrder.findUnique({ where: { providerOrderId: ev.providerOrderId } });
    if (!order) continue;
    if (ev.status === 'completed') { if (await creditOnRampOrder(order.id, ev.providerEventId, log)) credited++; }
    else if (ev.status === 'failed') await failOnRampOrder(order.id, ev.providerEventId);
  }
  return { received: events.length, credited };
}

export async function listOnRampOrders(userId: string) {
  const rows = await prisma.onRampOrder.findMany({ where: { userId, status: { not: 'QUOTED' } }, orderBy: { createdAt: 'desc' }, take: 50 });
  return rows.map((o) => ({ id: o.id, method: o.method, amount: usd(o.amountUsdc), youPay: o.youPayFiat.toFixed(2), currency: o.fiatCurrency, status: o.status.toLowerCase(), createdAt: o.createdAt.toISOString() }));
}
