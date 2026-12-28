/**
 * Payment links (FIXED / OPEN / TIP), tip pages, merchant checkouts ("Pay with username") and approvals.
 * All money moves are internal ledger transfers between Okxmoney balances (0% fee).
 */
import { randomBytes } from 'node:crypto';
import { prisma, type Checkout, type LedgerMode, type PaymentLink, type Prisma } from '@okxmoney/db';
import { CHECKOUT_APPROVAL_MINUTES, formatUsd, normaliseHandle, toMicro } from '@okxmoney/shared';
import { AppError } from '../../lib/errors';
import { randomToken } from '../../lib/crypto';
import { emitWebhookEvent, notify, pushRealtime } from '../../lib/events';
import { audit } from '../../lib/audit';
import { getOrCreateAccount, transfer } from '../ledger';
import { pushBalance, sideEffects, usd, webUrl } from './common';

type Log = { warn: (o: object, m: string) => void };

const SLUG_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
function makeSlug(len = 8): string {
  const b = randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += SLUG_ALPHABET[b[i]! % SLUG_ALPHABET.length];
  return s;
}

const DEFAULT_TIP_AMOUNTS = [toMicro('3'), toMicro('5'), toMicro('10'), toMicro('25')];

// ---------------------------------------------------------------- links

export function serializeLink(l: PaymentLink) {
  return {
    id: l.id, object: 'payment_link', slug: l.slug, type: l.type, amount: l.amount != null ? usd(l.amount) : null,
    suggestedAmounts: l.suggestedAmounts.map((a) => usd(a)), note: l.note, expiresAt: l.expiresAt?.toISOString() ?? null,
    active: l.active, views: l.views, paymentsCount: l.paymentsCount, totalReceived: usd(l.totalReceived), mode: l.mode,
    url: webUrl(`/l/${l.slug}`), createdAt: l.createdAt.toISOString(),
  };
}

export async function createLink(userId: string, mode: LedgerMode, input: { type: 'FIXED' | 'OPEN' | 'TIP'; amount?: bigint; suggestedAmounts?: bigint[]; note?: string; expiresAt?: Date }) {
  if (input.type === 'FIXED' && (!input.amount || input.amount < toMicro('1'))) throw new AppError(400, 'amount_required', 'A fixed link needs an amount of at least $1.00.');
  if (input.expiresAt && input.expiresAt.getTime() <= Date.now()) throw new AppError(400, 'invalid_expiry', 'Expiry must be in the future.');
  const suggested = input.suggestedAmounts?.length ? input.suggestedAmounts : input.type === 'TIP' ? DEFAULT_TIP_AMOUNTS : [];
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const l = await prisma.paymentLink.create({
        data: { userId, mode, slug: makeSlug(), type: input.type, amount: input.type === 'FIXED' ? input.amount! : null, suggestedAmounts: suggested, note: input.note ?? null, expiresAt: input.expiresAt ?? null },
      });
      return serializeLink(l);
    } catch (err) {
      if ((err as { code?: string }).code !== 'P2002') throw err;
    }
  }
  throw new AppError(500, 'slug_collision', 'Could not create a link. Try again.');
}

export async function listLinks(userId: string, mode?: LedgerMode) {
  const rows = await prisma.paymentLink.findMany({ where: { userId, active: true, ...(mode ? { mode } : {}) }, orderBy: { createdAt: 'desc' } });
  return rows.map(serializeLink);
}

export async function deleteLink(userId: string, id: string) {
  const r = await prisma.paymentLink.updateMany({ where: { id, userId, active: true }, data: { active: false } });
  if (r.count === 0) throw new AppError(404, 'not_found', 'Link not found.');
  return { id, deleted: true };
}

async function publicProfile(userId: string) {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { primaryHandle: true, displayName: true, avatarUrl: true, identities: { select: { platform: true, handle: true, verified: true } } } });
  return { handle: u.primaryHandle, displayName: u.displayName, avatarUrl: u.avatarUrl, platforms: u.identities.map((i) => ({ platform: i.platform, handle: i.handle, verified: i.verified })) };
}

export async function viewLink(slug: string) {
  const l = await prisma.paymentLink.findUnique({ where: { slug } });
  if (!l || !l.active) throw new AppError(404, 'not_found', 'This link does not exist or was turned off.');
  await prisma.paymentLink.update({ where: { id: l.id }, data: { views: { increment: 1 } } });
  const expired = Boolean(l.expiresAt && l.expiresAt.getTime() <= Date.now());
  return {
    slug: l.slug, type: l.type, amount: l.amount != null ? usd(l.amount) : null, suggestedAmounts: l.suggestedAmounts.map((a) => usd(a)), note: l.note,
    expired, expiresAt: l.expiresAt?.toISOString() ?? null, sandbox: l.mode === 'SANDBOX', recipient: await publicProfile(l.userId),
  };
}

/** Internal transfer payer → recipient that also records a Payment row for activity/receipts. */
async function internalPay(opts: { payerId: string; recipientId: string; amount: bigint; mode: LedgerMode; type: 'INTERNAL' | 'CHECKOUT'; note?: string | null; idempotencyKey: string; metadata: Record<string, unknown>; checkoutId?: string }) {
  const recipient = await prisma.user.findUniqueOrThrow({ where: { id: opts.recipientId }, select: { primaryHandle: true, displayName: true, avatarUrl: true } });
  return prisma.$transaction(async (tx) => {
    const from = await getOrCreateAccount(tx, 'USER', { userId: opts.payerId, mode: opts.mode });
    const to = await getOrCreateAccount(tx, 'USER', { userId: opts.recipientId, mode: opts.mode });
    const ltx = await transfer(tx, { fromAccountId: from.id, toAccountId: to.id, amount: opts.amount, type: opts.type === 'CHECKOUT' ? 'CHECKOUT' : 'LINK_PAYMENT', mode: opts.mode, idempotencyKey: opts.idempotencyKey, metadata: opts.metadata });
    return tx.payment.create({
      data: {
        type: opts.type, status: 'COMPLETED', mode: opts.mode, senderId: opts.payerId, recipientId: opts.recipientId,
        toPlatform: 'okxmoney', toHandle: recipient.primaryHandle, toDisplayName: recipient.displayName, toAvatarUrl: recipient.avatarUrl,
        amount: opts.amount, fee: 0n, note: opts.note ?? null, metadata: opts.metadata as Prisma.InputJsonValue, ledgerTxId: ltx.id, checkoutId: opts.checkoutId ?? null,
      },
    });
  });
}

export async function payLink(payerId: string, slug: string, input: { amount?: bigint; note?: string }, idemKey: string, log?: Log) {
  const l = await prisma.paymentLink.findUnique({ where: { slug } });
  if (!l || !l.active) throw new AppError(404, 'not_found', 'This link does not exist or was turned off.');
  if (l.expiresAt && l.expiresAt.getTime() <= Date.now()) throw new AppError(410, 'link_expired', 'This link has expired.');
  if (l.userId === payerId) throw new AppError(400, 'self_payment', 'You cannot pay your own link.');
  const amount = l.type === 'FIXED' ? l.amount! : input.amount;
  if (!amount || amount < toMicro('1')) throw new AppError(400, 'invalid_amount', 'The minimum is $1.00.');
  const payment = await internalPay({ payerId, recipientId: l.userId, amount, mode: l.mode, type: 'INTERNAL', note: input.note ?? l.note, idempotencyKey: `link:${l.id}:${payerId}:${idemKey}`, metadata: { linkId: l.id, slug: l.slug, linkType: l.type } });
  await prisma.paymentLink.update({ where: { id: l.id }, data: { paymentsCount: { increment: 1 }, totalReceived: { increment: amount } } });
  const payer = await prisma.user.findUniqueOrThrow({ where: { id: payerId }, select: { primaryHandle: true, displayName: true } });
  await sideEffects(log,
    () => notify(l.userId, 'payment.received', `${payer.displayName} sent you ${formatUsd(amount)}`, l.type === 'TIP' ? 'A tip from your link.' : 'Paid through your link.', { paymentId: payment.id }),
    () => emitWebhookEvent(l.userId, 'payment.created', { id: payment.id, object: 'payment', status: 'completed', amount: usd(amount), currency: 'USDC', from: { platform: 'okxmoney', handle: payer.primaryHandle }, link: l.slug }, l.mode),
    () => audit({ actorId: payerId, action: 'link.paid', target: l.id, after: { amount: usd(amount), paymentId: payment.id } }),
    () => pushBalance(payerId, l.mode),
    () => pushBalance(l.userId, l.mode),
  );
  return { status: 'completed', paymentId: payment.id, amount: usd(amount) };
}

async function findOkxmoneyUser(username: string) {
  const h = normaliseHandle(username).replace(/^okxmoney:/, '');
  if (!h) return null;
  const byPrimary = await prisma.user.findFirst({ where: { primaryHandle: { equals: h, mode: 'insensitive' }, deletedAt: null, status: { not: 'DELETED' } } });
  if (byPrimary) return byPrimary;
  const ident = await prisma.identity.findFirst({ where: { handleNormalised: h, user: { deletedAt: null, status: { not: 'DELETED' } } }, include: { user: true }, orderBy: { isPrimary: 'desc' } });
  return ident?.user ?? null;
}

export async function tipPage(handle: string) {
  const user = await findOkxmoneyUser(handle);
  if (!user) throw new AppError(404, 'not_found', 'No Okxmoney user with that username.');
  const link = await prisma.paymentLink.findFirst({ where: { userId: user.id, type: 'TIP', active: true, mode: 'LIVE' }, orderBy: { createdAt: 'desc' } });
  return {
    recipient: await publicProfile(user.id),
    slug: link?.slug ?? null,
    note: link?.note ?? null,
    suggestedAmounts: (link?.suggestedAmounts?.length ? link.suggestedAmounts : DEFAULT_TIP_AMOUNTS).map((a) => usd(a)),
  };
}

/** Tip by handle (no link needed): creates/uses the recipient's TIP link so stats are tracked. */
export async function ensureTipLink(handle: string) {
  const user = await findOkxmoneyUser(handle);
  if (!user) throw new AppError(404, 'not_found', 'No Okxmoney user with that username.');
  const link = await prisma.paymentLink.findFirst({ where: { userId: user.id, type: 'TIP', active: true, mode: 'LIVE' } });
  if (link) return link.slug;
  return (await createLink(user.id, 'LIVE', { type: 'TIP' })).slug;
}

// ---------------------------------------------------------------- checkouts

const CHECKOUT_TTL_MS = 24 * 60 * 60 * 1000;

function mask(handle: string) {
  return handle.length <= 2 ? `${handle[0] ?? ''}*` : `${handle.slice(0, 2)}${'*'.repeat(Math.max(1, handle.length - 3))}${handle.slice(-1)}`;
}

export function serializeCheckout(c: Checkout, extra: Record<string, unknown> = {}) {
  return {
    id: c.id, object: 'checkout', status: c.status.toLowerCase(), amount: usd(c.amount), currency: c.currency, description: c.description,
    successUrl: c.successUrl, cancelUrl: c.cancelUrl, metadata: c.metadata ?? null, mode: c.mode, paymentId: c.paymentId,
    approvalExpiresAt: c.approvalExpiresAt?.toISOString() ?? null, url: webUrl(`/pay/${c.id}`), createdAt: c.createdAt.toISOString(), ...extra,
  };
}

/** Lazily expire approvals (back to OPEN) and stale checkouts (EXPIRED). Also run by the worker. */
export async function expireCheckouts(now = new Date()) {
  const approvals = await prisma.checkout.findMany({ where: { status: 'AWAITING_APPROVAL', approvalExpiresAt: { lte: now } }, select: { id: true, merchantId: true, payerId: true } });
  for (const c of approvals) {
    const r = await prisma.checkout.updateMany({ where: { id: c.id, status: 'AWAITING_APPROVAL' }, data: { status: 'OPEN', approvalToken: null, approvalExpiresAt: null, payerId: null } });
    if (r.count) {
      await pushRealtime(c.merchantId, { type: 'checkout', checkoutId: c.id, status: 'approval_expired' }).catch(() => undefined);
      if (c.payerId) await pushRealtime(c.payerId, { type: 'checkout', checkoutId: c.id, status: 'expired' }).catch(() => undefined);
    }
  }
  const stale = await prisma.checkout.updateMany({ where: { status: 'OPEN', createdAt: { lte: new Date(now.getTime() - CHECKOUT_TTL_MS) } }, data: { status: 'EXPIRED' } });
  return { approvalsExpired: approvals.length, checkoutsExpired: stale.count };
}

async function freshCheckout(id: string) {
  const c = await prisma.checkout.findUnique({ where: { id } });
  if (!c) throw new AppError(404, 'not_found', 'Checkout not found.');
  const now = Date.now();
  if (c.status === 'AWAITING_APPROVAL' && c.approvalExpiresAt && c.approvalExpiresAt.getTime() <= now) { await expireCheckouts(); return prisma.checkout.findUniqueOrThrow({ where: { id } }); }
  if (c.status === 'OPEN' && now - c.createdAt.getTime() > CHECKOUT_TTL_MS) return prisma.checkout.update({ where: { id }, data: { status: 'EXPIRED' } });
  return c;
}

export async function createCheckout(merchantId: string, mode: LedgerMode, input: { amount: bigint; currency: string; description: string; successUrl: string; cancelUrl: string; metadata?: Record<string, unknown> }) {
  if (input.amount < toMicro('1')) throw new AppError(400, 'invalid_amount', 'The minimum is $1.00.');
  const c = await prisma.checkout.create({
    data: { merchantId, mode, amount: input.amount, currency: input.currency, description: input.description, successUrl: input.successUrl, cancelUrl: input.cancelUrl, metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined },
  });
  return serializeCheckout(c);
}

export async function getCheckoutForOwner(merchantId: string, id: string) {
  const c = await freshCheckout(id);
  if (c.merchantId !== merchantId) throw new AppError(404, 'not_found', 'Checkout not found.');
  return serializeCheckout(c);
}

export async function listCheckouts(merchantId: string) {
  const rows = await prisma.checkout.findMany({ where: { merchantId }, orderBy: { createdAt: 'desc' }, take: 100 });
  return rows.map((c) => serializeCheckout(c));
}

/** Public hosted checkout view (no secrets, masked payer). */
export async function viewCheckout(id: string) {
  const c = await freshCheckout(id);
  const merchant = await publicProfile(c.merchantId);
  let payer: { handle: string; avatarUrl: string | null } | null = null;
  if (c.payerId) {
    const p = await prisma.user.findUnique({ where: { id: c.payerId }, select: { primaryHandle: true, avatarUrl: true } });
    if (p) payer = { handle: mask(p.primaryHandle), avatarUrl: p.avatarUrl };
  }
  return {
    id: c.id, status: c.status.toLowerCase(), amount: usd(c.amount), currency: c.currency, description: c.description,
    merchant: { handle: merchant.handle, displayName: merchant.displayName, avatarUrl: merchant.avatarUrl },
    payer, approvalExpiresAt: c.approvalExpiresAt?.toISOString() ?? null, sandbox: c.mode === 'SANDBOX',
    successUrl: c.status === 'PAID' ? c.successUrl : null, cancelUrl: c.cancelUrl,
  };
}

/** Payer types their username on the hosted page → approval request pushed to their app. */
export async function identifyCheckoutPayer(id: string, username: string, log?: Log) {
  const c = await freshCheckout(id);
  if (c.status !== 'OPEN') throw new AppError(409, 'checkout_not_open', c.status === 'PAID' ? 'This checkout is already paid.' : c.status === 'AWAITING_APPROVAL' ? 'An approval is already pending. Check your Okxmoney app.' : 'This checkout is no longer open.');
  const payer = await findOkxmoneyUser(username);
  if (!payer || payer.status === 'FROZEN') throw new AppError(404, 'user_not_found', 'No Okxmoney user with that username. Check the spelling or sign up first.');
  if (payer.id === c.merchantId) throw new AppError(400, 'self_payment', 'You cannot pay your own checkout.');
  const approvalToken = randomToken(24);
  const approvalExpiresAt = new Date(Date.now() + CHECKOUT_APPROVAL_MINUTES * 60_000);
  const r = await prisma.checkout.updateMany({ where: { id: c.id, status: 'OPEN' }, data: { status: 'AWAITING_APPROVAL', payerId: payer.id, approvalToken, approvalExpiresAt } });
  if (r.count === 0) throw new AppError(409, 'checkout_not_open', 'This checkout is no longer open.');
  const merchant = await publicProfile(c.merchantId);
  await sideEffects(log,
    () => notify(payer.id, 'checkout.approval', `Approve ${formatUsd(c.amount)} to ${merchant.displayName}?`, c.description, { checkoutId: c.id, approvalId: c.id, approveUrl: webUrl(`/approve/${c.id}`), expiresAt: approvalExpiresAt.toISOString() }),
    () => pushRealtime(payer.id, { type: 'checkout', checkoutId: c.id, status: 'awaiting_approval' }),
    () => pushRealtime(c.merchantId, { type: 'checkout', checkoutId: c.id, status: 'awaiting_approval' }),
  );
  return { status: 'awaiting_approval', approvalExpiresAt: approvalExpiresAt.toISOString(), payer: { handle: mask(payer.primaryHandle), avatarUrl: payer.avatarUrl } };
}

export async function listApprovals(payerId: string) {
  await expireCheckouts();
  const rows = await prisma.checkout.findMany({ where: { payerId, status: 'AWAITING_APPROVAL', approvalExpiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
  return Promise.all(rows.map(async (c) => {
    const m = await publicProfile(c.merchantId);
    return { id: c.id, checkoutId: c.id, amount: usd(c.amount), fee: '0.00', currency: c.currency, description: c.description, merchant: { handle: m.handle, displayName: m.displayName, avatarUrl: m.avatarUrl }, expiresAt: c.approvalExpiresAt!.toISOString(), sandbox: c.mode === 'SANDBOX' };
  }));
}

async function approvalFor(payerId: string, idOrToken: string) {
  const c = (await prisma.checkout.findUnique({ where: { id: idOrToken } })) ?? (await prisma.checkout.findUnique({ where: { approvalToken: idOrToken } }));
  if (!c || c.payerId !== payerId) throw new AppError(404, 'not_found', 'Approval not found.');
  if (c.status !== 'AWAITING_APPROVAL') throw new AppError(409, 'approval_closed', c.status === 'PAID' ? 'Already paid.' : 'This approval is no longer pending.');
  if (!c.approvalExpiresAt || c.approvalExpiresAt.getTime() <= Date.now()) { await expireCheckouts(); throw new AppError(410, 'approval_expired', 'This approval expired. Ask the merchant to try again.'); }
  return c;
}

export async function approveCheckout(payerId: string, idOrToken: string, log?: Log) {
  const c = await approvalFor(payerId, idOrToken);
  const payment = await prisma.$transaction(async (tx) => {
    const claim = await tx.checkout.updateMany({ where: { id: c.id, payerId, status: 'AWAITING_APPROVAL', approvalExpiresAt: { gt: new Date() } }, data: { status: 'PAID' } });
    if (claim.count === 0) throw new AppError(409, 'approval_closed', 'This approval is no longer pending.');
    const merchant = await tx.user.findUniqueOrThrow({ where: { id: c.merchantId }, select: { primaryHandle: true, displayName: true, avatarUrl: true } });
    const from = await getOrCreateAccount(tx, 'USER', { userId: payerId, mode: c.mode });
    const to = await getOrCreateAccount(tx, 'USER', { userId: c.merchantId, mode: c.mode });
    const ltx = await transfer(tx, { fromAccountId: from.id, toAccountId: to.id, amount: c.amount, type: 'CHECKOUT', mode: c.mode, idempotencyKey: `checkout:${c.id}`, metadata: { checkoutId: c.id } });
    const p = await tx.payment.create({
      data: {
        type: 'CHECKOUT', status: 'COMPLETED', mode: c.mode, senderId: payerId, recipientId: c.merchantId, toPlatform: 'okxmoney', toHandle: merchant.primaryHandle,
        toDisplayName: merchant.displayName, toAvatarUrl: merchant.avatarUrl, amount: c.amount, fee: 0n, note: c.description, metadata: (c.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
        ledgerTxId: ltx.id, checkoutId: c.id,
      },
    });
    await tx.checkout.update({ where: { id: c.id }, data: { paymentId: p.id, approvalToken: null } });
    return p;
  });
  const payer = await prisma.user.findUniqueOrThrow({ where: { id: payerId }, select: { primaryHandle: true, displayName: true } });
  const data = { id: c.id, object: 'checkout', status: 'paid', amount: usd(c.amount), currency: c.currency, description: c.description, payment_id: payment.id, payer: { platform: 'okxmoney', handle: payer.primaryHandle }, metadata: c.metadata ?? null };
  await sideEffects(log,
    () => emitWebhookEvent(c.merchantId, 'checkout.paid', data, c.mode),
    () => emitWebhookEvent(c.merchantId, 'payment.created', { id: payment.id, object: 'payment', status: 'completed', amount: usd(c.amount), fee: '0.00', currency: 'USDC', checkout_id: c.id, from: { platform: 'okxmoney', handle: payer.primaryHandle }, created_at: payment.createdAt.toISOString() }, c.mode),
    () => notify(c.merchantId, 'payment.received', `${payer.displayName} paid ${formatUsd(c.amount)}`, c.description, { checkoutId: c.id, paymentId: payment.id }),
    () => pushRealtime(c.merchantId, { type: 'checkout', checkoutId: c.id, status: 'paid' }),
    () => pushRealtime(payerId, { type: 'checkout', checkoutId: c.id, status: 'paid' }),
    () => audit({ actorId: payerId, action: 'checkout.approved', target: c.id, after: { amount: usd(c.amount), paymentId: payment.id } }),
    () => pushBalance(payerId, c.mode),
    () => pushBalance(c.merchantId, c.mode),
  );
  return { status: 'paid', checkoutId: c.id, paymentId: payment.id, successUrl: c.successUrl };
}

export async function declineCheckout(payerId: string, idOrToken: string, log?: Log) {
  const c = await approvalFor(payerId, idOrToken);
  const r = await prisma.checkout.updateMany({ where: { id: c.id, payerId, status: 'AWAITING_APPROVAL' }, data: { status: 'CANCELLED', approvalToken: null } });
  if (r.count === 0) throw new AppError(409, 'approval_closed', 'This approval is no longer pending.');
  await sideEffects(log,
    () => pushRealtime(c.merchantId, { type: 'checkout', checkoutId: c.id, status: 'cancelled' }),
    () => pushRealtime(payerId, { type: 'checkout', checkoutId: c.id, status: 'cancelled' }),
  );
  return { status: 'cancelled', checkoutId: c.id, cancelUrl: c.cancelUrl };
}
