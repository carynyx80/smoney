/** Money requests and split bills. Paying a request is an internal payment to the requester. */
import { prisma, type MoneyRequest, type Platform } from '@okxmoney/db';
import { fromMicro, LIMITS, toMicro, type Recipient } from '@okxmoney/shared';
import { env } from '../env';
import { AppError, notFound } from '../lib/errors';
import { notify } from '../lib/events';
import { randomToken } from '../lib/crypto';
import { createPayment, resolveRecipient, type SenderInfo } from './payments';

export function shareUrl(token: string) {
  return `${env.WEB_URL.replace(/\/$/, '')}/r/${token}`;
}

export function serializeRequest(r: MoneyRequest & { requester?: { primaryHandle: string; displayName: string; avatarUrl: string | null } | null }, viewerId?: string) {
  return {
    id: r.id,
    direction: viewerId ? (r.requesterId === viewerId ? 'outgoing' : 'incoming') : undefined,
    amount: fromMicro(r.amount),
    note: r.note,
    status: r.status.toLowerCase(),
    to: { platform: r.toPlatform, handle: r.toHandle },
    requester: r.requester ? { handle: r.requester.primaryHandle, displayName: r.requester.displayName, avatarUrl: r.requester.avatarUrl } : undefined,
    shareUrl: shareUrl(r.shareToken),
    splitBillId: r.splitBillId,
    paymentId: r.paymentId,
    createdAt: r.createdAt.toISOString(),
  };
}

/** Pure: split `total` across n people; remainder micro-cents go to the first people. */
export function splitEvenly(total: bigint, n: number): bigint[] {
  if (n <= 0) return [];
  const each = total / BigInt(n);
  let rem = total - each * BigInt(n);
  return Array.from({ length: n }, () => {
    const extra = rem > 0n ? 1n : 0n;
    rem -= extra;
    return each + extra;
  });
}

async function createOne(requester: { id: string; displayName: string; primaryHandle: string }, to: Recipient, amount: bigint, note: string | undefined, splitBillId?: string) {
  if (amount < LIMITS.minPayment) throw new AppError(400, 'amount_too_small', `The minimum is $${fromMicro(LIMITS.minPayment)}.`);
  const rcpt = await resolveRecipient(prisma, to);
  if (rcpt.userId === requester.id) throw new AppError(400, 'self_request', 'You cannot request money from yourself.');
  const req = await prisma.moneyRequest.create({
    data: { requesterId: requester.id, payerId: rcpt.userId, toPlatform: rcpt.platform as Platform, toHandle: rcpt.handle, amount, note: note ?? null, shareToken: randomToken(16), splitBillId: splitBillId ?? null },
  });
  if (rcpt.userId) await notify(rcpt.userId, 'request.received', `@${requester.primaryHandle} requested $${fromMicro(amount)}`, note ? `"${note}"` : 'Tap to pay or decline.', { requestId: req.id });
  return req;
}

export async function createRequest(requester: { id: string; displayName: string; primaryHandle: string }, input: { to: Recipient; amount: string; note?: string }) {
  const req = await createOne(requester, input.to, toMicro(input.amount), input.note);
  return serializeRequest(req, requester.id);
}

export async function createSplit(requester: { id: string; displayName: string; primaryHandle: string }, input: { title: string; total: string; mode: 'EVEN' | 'CUSTOM'; people: { to: Recipient; amount?: string }[] }) {
  const total = toMicro(input.total);
  let amounts: bigint[];
  if (input.mode === 'EVEN') {
    // The requester pays their own share: split across people + 1.
    amounts = splitEvenly(total, input.people.length + 1).slice(1);
  } else {
    amounts = input.people.map((p) => {
      if (!p.amount) throw new AppError(400, 'validation_error', 'Each person needs an amount in a custom split.');
      return toMicro(p.amount);
    });
    const sum = amounts.reduce((a, b) => a + b, 0n);
    if (sum > total) throw new AppError(400, 'validation_error', 'The amounts add up to more than the total.');
  }
  const bill = await prisma.splitBill.create({ data: { creatorId: requester.id, title: input.title, total, mode: input.mode } });
  const created: MoneyRequest[] = [];
  for (let i = 0; i < input.people.length; i++) created.push(await createOne(requester, input.people[i]!.to, amounts[i]!, input.title, bill.id));
  return { id: bill.id, title: bill.title, total: fromMicro(total), mode: bill.mode, requests: created.map((r) => serializeRequest(r, requester.id)) };
}

async function myIdentityFilter(userId: string) {
  const ids = await prisma.identity.findMany({ where: { userId }, select: { platform: true, handleNormalised: true } });
  return ids.filter((i) => i.platform !== 'whatsapp').map((i) => ({ toPlatform: i.platform, toHandle: i.handleNormalised }));
}

export async function listRequests(userId: string) {
  const mine = await myIdentityFilter(userId);
  const [incoming, outgoing] = await Promise.all([
    prisma.moneyRequest.findMany({ where: { OR: [{ payerId: userId }, ...mine.map((m) => ({ ...m, payerId: null }))] }, orderBy: { createdAt: 'desc' }, take: 100, include: { requester: { select: { primaryHandle: true, displayName: true, avatarUrl: true } } } }),
    prisma.moneyRequest.findMany({ where: { requesterId: userId }, orderBy: { createdAt: 'desc' }, take: 100, include: { requester: { select: { primaryHandle: true, displayName: true, avatarUrl: true } } } }),
  ]);
  return { incoming: incoming.map((r) => serializeRequest(r, userId)), outgoing: outgoing.map((r) => serializeRequest(r, userId)) };
}

async function assertPayer(r: MoneyRequest, userId: string) {
  if (r.payerId === userId) return;
  if (!r.payerId) {
    const mine = await myIdentityFilter(userId);
    if (mine.some((m) => m.toPlatform === r.toPlatform && m.toHandle === r.toHandle)) return;
  }
  throw notFound('Request');
}

export async function payRequest(payer: SenderInfo, requestId: string, opts: { ip?: string } = {}) {
  const r = await prisma.moneyRequest.findUnique({ where: { id: requestId }, include: { requester: true } });
  if (!r) throw notFound('Request');
  await assertPayer(r, payer.id);
  if (r.status !== 'PENDING') throw new AppError(409, 'request_closed', `This request is already ${r.status.toLowerCase()}.`);
  const payment = await createPayment(
    payer,
    { to: { platform: 'okxmoney', handle: r.requester.primaryHandle }, amount: fromMicro(r.amount, 6), note: r.note ?? undefined, metadata: { requestId: r.id } },
    {
      type: 'REQUEST',
      ip: opts.ip,
      requireOnOkxmoney: true,
      inTx: async (tx, p) => {
        const locked = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM "MoneyRequest" WHERE id = ${r.id} FOR UPDATE`;
        if (locked[0]?.status !== 'PENDING') throw new AppError(409, 'request_closed', 'This request was already paid or declined.');
        await tx.moneyRequest.update({ where: { id: r.id }, data: { status: 'PAID', paymentId: p.id, payerId: payer.id } });
      },
    },
  );
  return { request: serializeRequest({ ...r, status: 'PAID', paymentId: payment.id, payerId: payer.id }, payer.id), payment };
}

export async function declineRequest(userId: string, requestId: string) {
  const r = await prisma.moneyRequest.findUnique({ where: { id: requestId } });
  if (!r) throw notFound('Request');
  if (r.requesterId === userId) {
    const res = await prisma.moneyRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    if (!res.count) throw new AppError(409, 'request_closed', 'This request is already closed.');
    return serializeRequest({ ...r, status: 'CANCELLED' }, userId);
  }
  await assertPayer(r, userId);
  const res = await prisma.moneyRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'DECLINED' } });
  if (!res.count) throw new AppError(409, 'request_closed', 'This request is already closed.');
  return serializeRequest({ ...r, status: 'DECLINED' }, userId);
}

export async function getPublicRequest(shareToken: string) {
  const r = await prisma.moneyRequest.findUnique({ where: { shareToken }, include: { requester: { select: { primaryHandle: true, displayName: true, avatarUrl: true } } } });
  if (!r) throw notFound('Request');
  return { id: r.id, amount: fromMicro(r.amount), note: r.note, status: r.status.toLowerCase(), requester: { handle: r.requester.primaryHandle, displayName: r.requester.displayName, avatarUrl: r.requester.avatarUrl }, createdAt: r.createdAt.toISOString() };
}
