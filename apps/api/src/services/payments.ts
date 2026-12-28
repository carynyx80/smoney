/**
 * Sending money.
 *  - Recipient on Okxmoney  → instant internal transfer (fee per FEE_CONFIG, 0% base).
 *  - Recipient not on Okxmoney → Escrow + claim link (256-bit token, only sha256 stored), ~1% fee taken now
 *    and split via collectFee; auto-refund (incl. fee) after 30 days.
 */
import { prisma, type Escrow, type LedgerMode, type Payment, type PaymentType, type Platform, type Prisma } from '@okxmoney/db';
import { CLAIM_TTL_DAYS, fromMicro, getTier, HANDLE_RULES, LIMITS, normaliseHandle, normalisePhone, quoteSend, toMicro, type PaymentObject, type Recipient, type TierId } from '@okxmoney/shared';
import { env } from '../env';
import { audit } from '../lib/audit';
import { privateTestCaps } from '../lib/access';
import { isProvenIdentity } from '../lib/identity';
import { AppError, notFound } from '../lib/errors';
import { emitWebhookEvent, notify, pushBalance } from '../lib/events';
import { hashPhone, randomToken, sha256 } from '../lib/crypto';
import { assertCountryAllowed, maskPhone } from '../lib/http';
import { collectFee, getOrCreateAccount, transfer, userAccount, type Tx } from './ledger';

export interface SenderInfo { id: string; kycLevel: string; tier: string; status: string; country: string | null; displayName?: string; primaryHandle?: string }

export interface ResolvedRecipient {
  userId: string | null;
  platform: Platform;
  handle: string; // display (masked for phones)
  handleNormalised: string; // phoneHash for whatsapp
  platformUserId: string | null;
  phoneHash: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}

type Db = Pick<Tx, 'user' | 'identity'>;

export async function resolveRecipient(db: Db, to: Recipient): Promise<ResolvedRecipient> {
  const platform = to.platform as Platform;
  if (platform === 'okxmoney') {
    const handle = normaliseHandle(to.handle);
    const u = await db.user.findUnique({ where: { primaryHandle: handle } });
    if (!u || u.status === 'DELETED') throw new AppError(404, 'recipient_not_found', `No Okxmoney user @${handle}.`);
    return { userId: u.id, platform, handle, handleNormalised: handle, platformUserId: u.id, phoneHash: null, displayName: u.displayName, avatarUrl: u.avatarUrl };
  }
  if (platform === 'whatsapp') {
    const phone = normalisePhone(to.handle);
    if (!phone) throw new AppError(400, 'invalid_recipient', 'Enter a phone number with country code.');
    const phoneHash = hashPhone(phone);
    const ident = await db.identity.findFirst({ where: { platform: 'whatsapp', phoneHash }, include: { user: true } });
    const userId = ident && ident.user.status !== 'DELETED' ? ident.userId : null;
    return { userId, platform, handle: maskPhone(phone), handleNormalised: phoneHash, platformUserId: null, phoneHash, displayName: ident?.user.displayName ?? null, avatarUrl: ident?.user.avatarUrl ?? null };
  }
  const handle = normaliseHandle(to.handle);
  const rule = HANDLE_RULES[platform as keyof typeof HANDLE_RULES];
  if (!rule || !rule.test(handle)) throw new AppError(400, 'invalid_recipient', `That is not a valid ${platform} username.`);
  const ident = to.platformUserId
    ? await db.identity.findUnique({ where: { platform_platformUserId: { platform, platformUserId: to.platformUserId } }, include: { user: true } })
    : (await db.identity.findMany({ where: { platform, handleNormalised: handle }, orderBy: { createdAt: 'desc' }, take: 20, include: { user: true } })).find((i) => isProvenIdentity(platform, i.platformUserId)) ?? null;
  const userId = ident && ident.user.status !== 'DELETED' ? ident.userId : null;
  return {
    userId,
    platform,
    handle,
    handleNormalised: handle,
    platformUserId: to.platformUserId ?? ident?.platformUserId ?? null,
    phoneHash: null,
    displayName: ident?.displayName ?? null,
    avatarUrl: ident?.avatarUrl ?? null,
  };
}

export interface LimitInput { amount: bigint; kycLevel: string; tier: string; status: string; sentToday: bigint; sentThisMonth: bigint; mode: LedgerMode }
/** Pure limit rules. Returns an error to throw, or null. */
export function limitViolation(i: LimitInput): AppError | null {
  if (i.status === 'FROZEN' || i.status === 'DELETED') return new AppError(403, 'account_frozen', 'Your account is frozen. Contact support.');
  if (i.amount < LIMITS.minPayment) return new AppError(400, 'amount_too_small', `The minimum is $${fromMicro(LIMITS.minPayment)}.`);
  const verified = i.kycLevel === 'FULL';
  let max: bigint = verified ? LIMITS.maxPaymentVerified : LIMITS.maxPaymentUnverified;
  if (i.status === 'LIMITED') max = max < toMicro('100') ? max : toMicro('100');
  if (i.amount > max) return new AppError(403, 'amount_too_large', verified || i.status === 'LIMITED' ? `The maximum per payment is $${fromMicro(max)}.` : `The maximum per payment is $${fromMicro(max)}. Verify your identity to send up to $${fromMicro(LIMITS.maxPaymentVerified)}.`);
  if (i.mode === 'SANDBOX') return null;
  const daily = verified ? LIMITS.dailySendVerified : LIMITS.dailySendUnverified;
  if (i.sentToday + i.amount > daily) return new AppError(403, 'daily_limit', `This would go over your daily limit of $${fromMicro(daily)}.`);
  const monthly = getTier(i.tier as TierId).monthlySendLimit;
  if (i.sentThisMonth + i.amount > monthly) return new AppError(403, 'monthly_limit', `This would go over your monthly limit of $${fromMicro(monthly)}. Stake $Okxmoney to raise it.`);
  return null;
}

async function sentSince(tx: Tx, userId: string, since: Date, mode: LedgerMode): Promise<bigint> {
  const agg = await tx.payment.aggregate({ where: { senderId: userId, mode, createdAt: { gte: since }, status: { in: ['COMPLETED', 'PENDING_CLAIM', 'CLAIMED'] } }, _sum: { amount: true } });
  return agg._sum.amount ?? 0n;
}

const STATUS_MAP: Record<string, PaymentObject['status']> = { COMPLETED: 'completed', PENDING_CLAIM: 'pending_claim', CLAIMED: 'claimed', REFUNDED: 'refunded', CANCELLED: 'cancelled', FAILED: 'failed' };

export function claimUrlFor(token: string): string {
  return `${env.WEB_URL.replace(/\/$/, '')}/claim/${token}`;
}

export function toPaymentObject(p: Payment & { escrow?: Escrow | null }, claimUrl: string | null = null): PaymentObject & { mode: string; type: string; recipient: { displayName: string | null; avatarUrl: string | null } } {
  return {
    id: p.id,
    object: 'payment',
    status: STATUS_MAP[p.status] ?? 'failed',
    amount: fromMicro(p.amount),
    fee: fromMicro(p.fee),
    currency: 'USDC',
    to: { platform: p.toPlatform, handle: p.toHandle, ...(p.toPlatformUserId && p.toPlatform !== 'whatsapp' ? { platformUserId: p.toPlatformUserId } : {}) },
    note: p.note,
    claim_url: claimUrl,
    expires_at: p.escrow ? p.escrow.expiresAt.toISOString() : null,
    metadata: (p.metadata as Record<string, unknown> | null) ?? null,
    created_at: p.createdAt.toISOString(),
    mode: p.mode,
    type: p.type,
    recipient: { displayName: p.toDisplayName, avatarUrl: p.toAvatarUrl },
  };
}

export interface CreatePaymentOptions {
  mode?: LedgerMode;
  apiKeyId?: string | null;
  type?: PaymentType;
  checkoutId?: string | null;
  ip?: string;
  /** Extra writes in the same DB transaction (e.g. lock + mark a request paid). Throw to roll back. */
  inTx?: (tx: Tx, payment: Payment) => Promise<void>;
  /** Require the recipient to be on Okxmoney (checkouts, requests). */
  requireOnOkxmoney?: boolean;
}

export interface CreatePaymentInput { to: Recipient; amount: string; note?: string; metadata?: Record<string, unknown> }

export async function createPayment(sender: SenderInfo, input: CreatePaymentInput, opts: CreatePaymentOptions = {}): Promise<ReturnType<typeof toPaymentObject>> {
  const mode: LedgerMode = opts.mode ?? 'LIVE';
  assertCountryAllowed(sender.country);
  let amount: bigint;
  try {
    amount = toMicro(input.amount);
  } catch {
    throw new AppError(400, 'validation_error', 'Amount like "25.00"');
  }
  let claimToken = null as string | null;
  const result = await prisma.$transaction(
    async (tx) => {
      const fresh = await tx.user.findUniqueOrThrow({ where: { id: sender.id }, select: { kycLevel: true, tier: true, status: true } });
      const rcpt = await resolveRecipient(tx, input.to);
      if (rcpt.userId === sender.id) throw new AppError(400, 'self_payment', 'You cannot send money to yourself.');
      if (opts.requireOnOkxmoney && !rcpt.userId) throw new AppError(404, 'recipient_not_found', 'That person is not on Okxmoney yet.');
      const now = new Date();
      const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const violation = limitViolation({ amount, kycLevel: fresh.kycLevel, tier: fresh.tier, status: fresh.status, sentToday: await sentSince(tx, sender.id, startOfDay, mode), sentThisMonth: await sentSince(tx, sender.id, startOfMonth, mode), mode });
      if (violation) throw violation;
      const caps = mode === 'LIVE' ? privateTestCaps(env) : null;
      if (caps && amount > caps.perPayment) throw new AppError(403, 'amount_too_large', `During the private test the maximum per payment is $${fromMicro(caps.perPayment)}.`);
      if (caps && (await sentSince(tx, sender.id, startOfDay, mode)) + amount > caps.perDay) throw new AppError(403, 'daily_limit', `During the private test you can send up to $${fromMicro(caps.perDay)} a day.`);

      const onOkxmoney = Boolean(rcpt.userId);
      const quote = quoteSend(amount, onOkxmoney, fresh.tier as TierId);
      const from = await userAccount(tx, sender.id, mode);
      const base = {
        type: opts.type ?? (opts.apiKeyId ? 'API' : onOkxmoney ? 'INTERNAL' : 'ESCROW'),
        mode,
        senderId: sender.id,
        toPlatform: rcpt.platform,
        toHandle: rcpt.handle,
        toPlatformUserId: rcpt.platformUserId,
        toDisplayName: rcpt.displayName,
        toAvatarUrl: rcpt.avatarUrl,
        amount,
        fee: quote.fee,
        note: input.note ?? null,
        metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
        apiKeyId: opts.apiKeyId ?? null,
        checkoutId: opts.checkoutId ?? null,
      } as const;

      let payment: Payment & { escrow?: Escrow | null };
      if (onOkxmoney) {
        payment = await tx.payment.create({ data: { ...base, status: 'COMPLETED', recipientId: rcpt.userId } });
        const to = await userAccount(tx, rcpt.userId!, mode);
        const ltx = await transfer(tx, { fromAccountId: from.id, toAccountId: to.id, amount, type: 'PAYMENT', mode, idempotencyKey: `payment:${payment.id}`, metadata: { paymentId: payment.id } });
        await collectFee(tx, { fromAccountId: from.id, fee: quote.fee, source: 'payment', mode, idempotencyKey: `payment-fee:${payment.id}`, metadata: { paymentId: payment.id } });
        payment = await tx.payment.update({ where: { id: payment.id }, data: { ledgerTxId: ltx.id } });
      } else {
        claimToken = randomToken(32);
        const escrow = await tx.escrow.create({
          data: {
            senderId: sender.id,
            platform: rcpt.platform,
            platformUserId: rcpt.platformUserId,
            handleNormalised: rcpt.handleNormalised,
            phoneHash: rcpt.phoneHash,
            amount,
            feeAmount: quote.fee,
            claimTokenHash: sha256(claimToken),
            expiresAt: new Date(now.getTime() + CLAIM_TTL_DAYS * 24 * 60 * 60 * 1000),
            mode,
          },
        });
        payment = await tx.payment.create({ data: { ...base, status: 'PENDING_CLAIM', escrowId: escrow.id } });
        const escrowAcct = await getOrCreateAccount(tx, 'ESCROW', { mode });
        const ltx = await transfer(tx, { fromAccountId: from.id, toAccountId: escrowAcct.id, amount, type: 'ESCROW_HOLD', mode, idempotencyKey: `escrow-hold:${escrow.id}`, metadata: { paymentId: payment.id, escrowId: escrow.id } });
        await collectFee(tx, { fromAccountId: from.id, fee: quote.fee, source: 'escrow', mode, idempotencyKey: `escrow-fee:${escrow.id}`, metadata: { paymentId: payment.id, escrowId: escrow.id } });
        payment = await tx.payment.update({ where: { id: payment.id }, data: { ledgerTxId: ltx.id }, include: { escrow: true } });
      }
      if (rcpt.platform !== 'whatsapp') {
        await tx.contact.upsert({
          where: { userId_platform_handle: { userId: sender.id, platform: rcpt.platform, handle: rcpt.handle } },
          create: { userId: sender.id, platform: rcpt.platform, handle: rcpt.handle, displayName: rcpt.displayName ?? rcpt.handle, avatarUrl: rcpt.avatarUrl, lastPaidAt: now },
          update: { lastPaidAt: now },
        });
      }
      if (opts.inTx) await opts.inTx(tx, payment);
      return { payment, recipientUserId: rcpt.userId };
    },
    { timeout: 15000 },
  );

  const { payment, recipientUserId } = result;
  const obj = toPaymentObject(payment, claimToken ? claimUrlFor(claimToken) : null);
  // ---- post-commit side effects ----
  await audit({ actorId: sender.id, action: 'payment.create', target: payment.id, after: { amount: obj.amount, fee: obj.fee, status: obj.status, to: obj.to, mode }, ip: opts.ip });
  await pushBalance(sender.id, mode);
  const webhookData = { ...obj, claim_url: null };
  await emitWebhookEvent(sender.id, 'payment.created', webhookData, mode);
  if (recipientUserId) {
    await pushBalance(recipientUserId, mode);
    if (mode === 'LIVE') {
      const who = sender.displayName ?? (sender.primaryHandle ? `@${sender.primaryHandle}` : 'Someone');
      await notify(recipientUserId, 'payment.received', `${who} sent you $${obj.amount}`, input.note ? `"${input.note}"` : 'It is in your balance now.', { paymentId: payment.id });
    }
  }
  return obj;
}

export async function getPayment(userId: string, id: string, mode: LedgerMode) {
  const p = await prisma.payment.findFirst({ where: { id, mode, OR: [{ senderId: userId }, { recipientId: userId }] }, include: { escrow: true } });
  if (!p) throw notFound('Payment');
  return toPaymentObject(p);
}

export async function listPayments(userId: string, mode: LedgerMode, opts: { limit?: number; cursor?: string }) {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const rows = await prisma.payment.findMany({
    where: { senderId: userId, mode },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    include: { escrow: true },
  });
  const page = rows.slice(0, limit);
  return { object: 'list', data: page.map((p) => toPaymentObject(p)), has_more: rows.length > limit, next_cursor: rows.length > limit ? page[page.length - 1]!.id : null };
}
