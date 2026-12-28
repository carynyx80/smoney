/**
 * Escrow claims, refunds, cancellations and reminders.
 * Claim and refund both lock the escrow row (SELECT ... FOR UPDATE) and re-check status inside the
 * transaction, so a payment can never be both claimed and refunded, and a refund happens exactly once.
 */
import { prisma, type Escrow, type LedgerMode } from '@okxmoney/db';
import { fromMicro, LIMITS, splitFee } from '@okxmoney/shared';
import { audit } from '../lib/audit';
import { isProvenIdentity } from '../lib/identity';
import { AppError, notFound } from '../lib/errors';
import { emitWebhookEvent, notify, pushBalance } from '../lib/events';
import { sha256 } from '../lib/crypto';
import { maskHandle } from '../lib/http';
import { getOrCreateAccount, lockAccounts, postTransaction, transfer, userAccount, type EntryInput, type Tx } from './ledger';
import { toPaymentObject } from './payments';

const DAY = 24 * 60 * 60 * 1000;

export interface IdentityLike { platform: string; platformUserId: string; handleNormalised: string; phoneHash: string | null }
export interface EscrowLike { platform: string; platformUserId: string | null; handleNormalised: string; phoneHash: string | null }

/** Pure: does one of the user's proven identities match the escrow target? */
export function identityMatchesEscrow(escrow: EscrowLike, identities: IdentityLike[]): boolean {
  if (escrow.platform === 'whatsapp') return Boolean(escrow.phoneHash) && identities.some((i) => i.platform === 'whatsapp' && i.phoneHash === escrow.phoneHash);
  if (escrow.platformUserId) return identities.some((i) => i.platform === escrow.platform && i.platformUserId === escrow.platformUserId);
  return identities.some((i) => i.platform === escrow.platform && i.handleNormalised === escrow.handleNormalised);
}

export type ClaimDecision = 'ok' | 'already_yours' | 'unavailable' | 'expired' | 'mismatch';
/** Pure claim decision, evaluated on the locked row. */
export function decideClaim(escrow: EscrowLike & { status: string; expiresAt: Date; claimedByUserId: string | null; senderId: string }, userId: string, identities: IdentityLike[], now = new Date()): ClaimDecision {
  if (escrow.status === 'CLAIMED') return escrow.claimedByUserId === userId ? 'already_yours' : 'unavailable';
  if (escrow.status !== 'PENDING') return 'unavailable';
  if (escrow.expiresAt <= now) return 'expired';
  if (!identityMatchesEscrow(escrow, identities)) return 'mismatch';
  return 'ok';
}

/** Pure: reminder days now due (day 7/21/28) that were not sent yet. */
export function dueReminders(createdAt: Date, now: Date, sent: number[], days: readonly number[] = LIMITS.reminderDays): number[] {
  const age = Math.floor((now.getTime() - createdAt.getTime()) / DAY);
  return days.filter((d) => age >= d && !sent.includes(d));
}

async function lockEscrow(tx: Tx, where: { id?: string; tokenHash?: string }): Promise<Escrow | null> {
  const rows = where.id
    ? await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Escrow" WHERE id = ${where.id} FOR UPDATE`
    : await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Escrow" WHERE "claimTokenHash" = ${where.tokenHash!} FOR UPDATE`;
  if (!rows.length) return null;
  return tx.escrow.findUnique({ where: { id: rows[0]!.id } });
}

// ---------------- Public claim info ----------------
export async function getClaimInfo(token: string) {
  const escrow = await prisma.escrow.findUnique({ where: { claimTokenHash: sha256(token) }, include: { sender: true, payment: true } });
  if (!escrow) throw notFound('Claim link');
  const status = escrow.status === 'PENDING' && escrow.expiresAt <= new Date() ? 'expired' : escrow.status.toLowerCase();
  return {
    senderName: escrow.sender.displayName,
    senderHandle: escrow.sender.primaryHandle,
    senderAvatar: escrow.sender.avatarUrl,
    amount: fromMicro(escrow.amount),
    note: escrow.payment?.note ?? null,
    platform: escrow.platform,
    handle: escrow.platform === 'whatsapp' ? (escrow.payment?.toHandle ?? 'your number') : maskHandle(escrow.handleNormalised),
    status,
    expiresAt: escrow.expiresAt.toISOString(),
    needsOtp: escrow.platform === 'whatsapp',
    paperMode: escrow.mode === 'SANDBOX' ? 'sandbox' : undefined,
  };
}

export async function escrowIdForToken(token: string): Promise<Escrow> {
  const escrow = await prisma.escrow.findUnique({ where: { claimTokenHash: sha256(token) } });
  if (!escrow) throw notFound('Claim link');
  return escrow;
}

// ---------------- Claim ----------------
export async function claimEscrow(token: string, userId: string, opts: { ip?: string } = {}): Promise<{ status: 'claimed'; amount: string; paymentId: string | null }> {
  const tokenHash = sha256(token);
  let failure: { escrowId: string; reason: string } | null = null;
  try {
    const out = await prisma.$transaction(
      async (tx) => {
        const escrow = await lockEscrow(tx, { tokenHash });
        if (!escrow) throw notFound('Claim link');
        const identities = await tx.identity.findMany({ where: { userId }, select: { platform: true, platformUserId: true, handleNormalised: true, phoneHash: true } });
        const decision = decideClaim(escrow, userId, identities.filter((i) => isProvenIdentity(i.platform, i.platformUserId)));
        if (decision === 'already_yours') {
          const p = await tx.payment.findUnique({ where: { escrowId: escrow.id } });
          return { escrow, paymentId: p?.id ?? null, fresh: false };
        }
        if (decision !== 'ok') {
          failure = { escrowId: escrow.id, reason: decision };
          if (decision === 'expired') throw new AppError(410, 'claim_expired', 'This link expired and the money went back to the sender.');
          if (decision === 'unavailable') throw new AppError(409, 'claim_unavailable', 'This payment is no longer available to claim.');
          throw new AppError(403, 'identity_mismatch', 'This payment was sent to a different account. Sign in with the account it was sent to.');
        }
        const from = await getOrCreateAccount(tx, 'ESCROW', { mode: escrow.mode });
        const to = await userAccount(tx, userId, escrow.mode);
        await transfer(tx, { fromAccountId: from.id, toAccountId: to.id, amount: escrow.amount, type: 'ESCROW_CLAIM', mode: escrow.mode, idempotencyKey: `escrow-claim:${escrow.id}`, metadata: { escrowId: escrow.id } });
        const updated = await tx.escrow.update({ where: { id: escrow.id }, data: { status: 'CLAIMED', claimedByUserId: userId, claimedAt: new Date() } });
        const p = await tx.payment.update({ where: { escrowId: escrow.id }, data: { status: 'CLAIMED', recipientId: userId } });
        await tx.claim.create({ data: { escrowId: escrow.id, userId, success: true, ip: opts.ip ?? null } });
        return { escrow: updated, paymentId: p.id, fresh: true };
      },
      { timeout: 15000 },
    );
    if (out.fresh) await afterClaim(out.escrow, userId, opts.ip);
    return { status: 'claimed', amount: fromMicro(out.escrow.amount), paymentId: out.paymentId };
  } catch (err) {
    const f = failure as { escrowId: string; reason: string } | null;
    if (f) await prisma.claim.create({ data: { escrowId: f.escrowId, userId, success: false, reason: f.reason, ip: opts.ip ?? null } }).catch(() => undefined);
    throw err;
  }
}

async function afterClaim(escrow: Escrow, claimerId: string, ip?: string) {
  const payment = await prisma.payment.findUnique({ where: { escrowId: escrow.id }, include: { escrow: true } });
  const claimer = await prisma.user.findUnique({ where: { id: claimerId }, select: { displayName: true, primaryHandle: true } });
  await audit({ actorId: claimerId, action: 'escrow.claim', target: escrow.id, after: { amount: fromMicro(escrow.amount) }, ip });
  await pushBalance(claimerId, escrow.mode);
  if (escrow.mode === 'LIVE') {
    await notify(escrow.senderId, 'payment.claimed', `@${claimer?.primaryHandle ?? 'they'} claimed your $${fromMicro(escrow.amount)}`, 'Your payment was claimed.', { escrowId: escrow.id, paymentId: payment?.id });
    await notify(claimerId, 'payment.received', `You claimed $${fromMicro(escrow.amount)}`, 'It is in your balance now.', { escrowId: escrow.id, paymentId: payment?.id });
  }
  if (payment) await emitWebhookEvent(escrow.senderId, 'payment.claimed', toPaymentObject(payment), escrow.mode);
}

// ---------------- Refunds ----------------
export type RefundReason = 'expired' | 'cancelled' | 'admin';

/**
 * Refund amount + fee to the sender exactly once. The fee is reversed out of the fee buckets
 * (burn / holder rewards / ops); any shortfall (e.g. burn reserve already spent on a buy-back)
 * is covered by COMPANY_FLOAT so the sender always gets a full refund.
 */
export async function refundEscrow(escrowId: string, reason: RefundReason, opts: { now?: Date; actorId?: string; ip?: string; requireSenderId?: string } = {}): Promise<{ refunded: boolean; status: string }> {
  const now = opts.now ?? new Date();
  const out = await prisma.$transaction(
    async (tx) => {
      const escrow = await lockEscrow(tx, { id: escrowId });
      if (!escrow) throw notFound('Payment');
      if (opts.requireSenderId && escrow.senderId !== opts.requireSenderId) throw notFound('Payment');
      if (escrow.status !== 'PENDING') return { refunded: false, escrow };
      if (reason === 'expired' && escrow.expiresAt > now) return { refunded: false, escrow };
      const mode: LedgerMode = escrow.mode;
      const escrowAcct = await getOrCreateAccount(tx, 'ESCROW', { mode });
      const sender = await userAccount(tx, escrow.senderId, mode);
      const entries: EntryInput[] = [
        { accountId: escrowAcct.id, amount: escrow.amount, direction: 'DEBIT' },
        { accountId: sender.id, amount: escrow.amount + escrow.feeAmount, direction: 'CREDIT' },
      ];
      if (escrow.feeAmount > 0n) {
        const split = splitFee(escrow.feeAmount);
        const burn = await getOrCreateAccount(tx, 'BURN_RESERVE', { mode });
        const holder = await getOrCreateAccount(tx, 'HOLDER_REWARDS', { mode });
        const ops = await getOrCreateAccount(tx, 'OPS', { mode });
        const float = await getOrCreateAccount(tx, 'COMPANY_FLOAT', { mode });
        const locked = await lockAccounts(tx, [burn.id, holder.id, ops.id]);
        const bal = (id: string) => locked.find((l) => l.id === id)?.balance ?? 0n;
        let shortfall = 0n;
        for (const [acct, share] of [
          [burn.id, split.burn],
          [holder.id, split.holderRewards],
          [ops.id, split.ops],
        ] as const) {
          if (share <= 0n) continue;
          const take = bal(acct) >= share ? share : bal(acct) > 0n ? bal(acct) : 0n;
          if (take > 0n) entries.push({ accountId: acct, amount: take, direction: 'DEBIT' });
          shortfall += share - take;
        }
        if (shortfall > 0n) entries.push({ accountId: float.id, amount: shortfall, direction: 'DEBIT' });
      }
      await postTransaction(tx, { type: reason === 'cancelled' ? 'ESCROW_CANCEL' : 'ESCROW_REFUND', mode, idempotencyKey: `escrow-refund:${escrow.id}`, metadata: { escrowId: escrow.id, reason, fee: escrow.feeAmount.toString() }, entries });
      const status = reason === 'cancelled' ? 'CANCELLED' : 'REFUNDED';
      const updated = await tx.escrow.update({ where: { id: escrow.id }, data: { status, refundedAt: now } });
      await tx.payment.updateMany({ where: { escrowId: escrow.id }, data: { status } });
      return { refunded: true, escrow: updated };
    },
    { timeout: 15000 },
  );
  if (out.refunded) await afterRefund(out.escrow, reason, opts);
  return { refunded: out.refunded, status: out.escrow.status };
}

async function afterRefund(escrow: Escrow, reason: RefundReason, opts: { actorId?: string; ip?: string }) {
  const payment = await prisma.payment.findUnique({ where: { escrowId: escrow.id }, include: { escrow: true } });
  const total = fromMicro(escrow.amount + escrow.feeAmount);
  await audit({ actorId: opts.actorId ?? null, action: `escrow.refund.${reason}`, target: escrow.id, after: { refunded: total }, ip: opts.ip });
  await pushBalance(escrow.senderId, escrow.mode);
  if (escrow.mode === 'LIVE') {
    const title = reason === 'cancelled' ? `Payment cancelled: $${total} is back` : `$${total} is back in your balance`;
    const body = reason === 'expired' ? 'Your payment was not claimed in 30 days, so we sent it back, fee included.' : 'The full amount, fee included, was returned.';
    await notify(escrow.senderId, 'payment.refunded', title, body, { escrowId: escrow.id, paymentId: payment?.id });
  }
  if (payment) await emitWebhookEvent(escrow.senderId, 'payment.refunded', toPaymentObject(payment), escrow.mode);
}

/** Worker job (every 10 min): refund PENDING escrows past expiresAt. Safe to run concurrently. */
export async function refundExpiredEscrows(now: Date = new Date()): Promise<{ checked: number; refunded: number }> {
  const due = await prisma.escrow.findMany({ where: { status: 'PENDING', expiresAt: { lte: now } }, select: { id: true }, take: 500, orderBy: { expiresAt: 'asc' } });
  let refunded = 0;
  for (const e of due) {
    try {
      const r = await refundEscrow(e.id, 'expired', { now });
      if (r.refunded) refunded++;
    } catch (err) {
      console.error('[escrow] refund failed', e.id, (err as Error).message);
    }
  }
  return { checked: due.length, refunded };
}

/** Sender cancels an unclaimed payment: full refund (amount + fee). */
export async function cancelPayment(userId: string, paymentId: string, mode: LedgerMode, ip?: string) {
  const p = await prisma.payment.findFirst({ where: { id: paymentId, senderId: userId, mode } });
  if (!p) throw notFound('Payment');
  if (!p.escrowId) throw new AppError(409, 'not_cancellable', 'Only unclaimed payments can be cancelled.');
  const r = await refundEscrow(p.escrowId, 'cancelled', { actorId: userId, ip, requireSenderId: userId });
  const fresh = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { escrow: true } });
  if (!r.refunded && fresh.status !== 'CANCELLED') throw new AppError(409, 'not_cancellable', fresh.status === 'CLAIMED' ? 'This payment was already claimed.' : 'This payment can no longer be cancelled.');
  return toPaymentObject(fresh);
}

/** Worker job: remind senders on day 7, 21 and 28 about unclaimed payments. */
export async function sendEscrowReminders(now: Date = new Date()): Promise<{ sent: number }> {
  const pending = await prisma.escrow.findMany({ where: { status: 'PENDING', expiresAt: { gt: now }, mode: 'LIVE', createdAt: { lte: new Date(now.getTime() - 7 * DAY) } }, take: 1000, include: { payment: true } });
  let sent = 0;
  for (const e of pending) {
    const due = dueReminders(e.createdAt, now, e.remindersSent);
    if (!due.length) continue;
    const res = await prisma.escrow.updateMany({ where: { id: e.id, status: 'PENDING', NOT: { remindersSent: { hasSome: due } } }, data: { remindersSent: { push: due } } });
    if (res.count !== 1) continue;
    const daysLeft = Math.max(0, Math.ceil((e.expiresAt.getTime() - now.getTime()) / DAY));
    const who = e.platform === 'whatsapp' ? (e.payment?.toHandle ?? 'them') : `@${e.handleNormalised}`;
    await notify(e.senderId, 'claim.opened', `${who} hasn't claimed $${fromMicro(e.amount)} yet`, `Share the claim link again. ${daysLeft} day${daysLeft === 1 ? '' : 's'} left before it comes back to you.`, { escrowId: e.id, paymentId: e.payment?.id, reminderDay: Math.max(...due) });
    sent++;
  }
  return { sent };
}
