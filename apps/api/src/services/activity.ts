/** Unified activity feed across payments, card, add money and cash out. */
import { prisma } from '@okxmoney/db';
import { fromMicro, PLATFORM_LABEL, type Platform } from '@okxmoney/shared';
import { env } from '../env';

export type ActivityKind = 'sent' | 'received' | 'card' | 'add_money' | 'cash_out' | 'fee' | 'refund';
export type ActivityStatus = 'pending' | 'claimed' | 'refunded' | 'completed' | 'failed';
export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  title: string;
  subtitle: string;
  amount: string;
  status: ActivityStatus;
  createdAt: string;
  counterparty?: { platform: string; handle: string; displayName: string; avatarUrl: string | null };
  receiptUrl?: string;
}

export const ACTIVITY_FILTERS = ['all', 'sent', 'received', 'card', 'add_money', 'cash_out', 'fees'] as const;
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number];

const MINUS = '−';
export function signed(micro: bigint, sign: '+' | '-'): string {
  return `${sign === '-' ? MINUS : '+'}${fromMicro(micro < 0n ? -micro : micro)}`;
}

const PAYMENT_STATUS: Record<string, ActivityStatus> = { COMPLETED: 'completed', PENDING_CLAIM: 'pending', CLAIMED: 'claimed', REFUNDED: 'refunded', CANCELLED: 'refunded', FAILED: 'failed' };
const CARD_STATUS: Record<string, ActivityStatus> = { AUTHORIZED: 'pending', SETTLED: 'completed', DECLINED: 'failed', REVERSED: 'refunded' };
const ONRAMP_STATUS: Record<string, ActivityStatus> = { PENDING: 'pending', COMPLETED: 'completed', FAILED: 'failed', QUOTED: 'pending' };
const DEPOSIT_STATUS: Record<string, ActivityStatus> = { DETECTED: 'pending', CONFIRMING: 'pending', CREDITED: 'completed', SWEPT: 'completed', FAILED: 'failed' };
const PAYOUT_STATUS: Record<string, ActivityStatus> = { PROCESSING: 'pending', SENT: 'completed', FAILED: 'failed', REFUNDED: 'refunded' };

function receipt(id: string) {
  return `${env.WEB_URL.replace(/\/$/, '')}/app/activity?id=${encodeURIComponent(id)}`;
}

function platformLabel(p: string) {
  return PLATFORM_LABEL[p as Platform] ?? p;
}

export function encodeCursor(d: Date): string {
  return Buffer.from(d.toISOString()).toString('base64url');
}
export function decodeCursor(c?: string | null): Date | null {
  if (!c) return null;
  const d = new Date(Buffer.from(c, 'base64url').toString('utf8'));
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function getActivity(userId: string, opts: { filter?: ActivityFilter; q?: string; cursor?: string; limit?: number } = {}) {
  const filter = opts.filter ?? 'all';
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  const before = decodeCursor(opts.cursor);
  const createdAt = before ? { lt: before } : undefined;
  const take = limit * 2;
  const want = (k: ActivityFilter) => filter === 'all' || filter === k;
  const items: (ActivityItem & { _t: Date })[] = [];

  if (want('sent') || want('fees') || filter === 'all') {
    const sent = await prisma.payment.findMany({ where: { senderId: userId, mode: 'LIVE', createdAt }, orderBy: { createdAt: 'desc' }, take, include: { escrow: true } });
    for (const p of sent) {
      const cp = { platform: p.toPlatform, handle: p.toHandle, displayName: p.toDisplayName ?? p.toHandle, avatarUrl: p.toAvatarUrl };
      if (want('sent')) {
        items.push({ _t: p.createdAt, id: p.id, kind: 'sent', title: `To ${p.toPlatform === 'whatsapp' ? p.toHandle : `@${p.toHandle}`}`, subtitle: p.note ?? (p.status === 'PENDING_CLAIM' ? `Waiting for them to claim on ${platformLabel(p.toPlatform)}` : platformLabel(p.toPlatform)), amount: signed(p.amount, '-'), status: PAYMENT_STATUS[p.status] ?? 'completed', createdAt: p.createdAt.toISOString(), counterparty: cp, receiptUrl: receipt(p.id) });
        if (p.escrow && (p.escrow.status === 'REFUNDED' || p.escrow.status === 'CANCELLED') && p.escrow.refundedAt && (!before || p.escrow.refundedAt < before)) {
          items.push({ _t: p.escrow.refundedAt, id: `refund_${p.id}`, kind: 'refund', title: p.escrow.status === 'CANCELLED' ? 'Payment cancelled' : 'Unclaimed payment returned', subtitle: `To @${p.toHandle}, fee included`, amount: signed(p.amount + p.fee, '+'), status: 'completed', createdAt: p.escrow.refundedAt.toISOString(), counterparty: cp, receiptUrl: receipt(p.id) });
        }
      }
      if (want('fees') && p.fee > 0n) {
        items.push({ _t: p.createdAt, id: `fee_${p.id}`, kind: 'fee', title: 'Send fee', subtitle: `Payment to @${p.toHandle}`, amount: signed(p.fee, '-'), status: p.status === 'REFUNDED' || p.status === 'CANCELLED' ? 'refunded' : 'completed', createdAt: p.createdAt.toISOString(), receiptUrl: receipt(p.id) });
      }
    }
  }
  if (want('received')) {
    const recv = await prisma.payment.findMany({ where: { recipientId: userId, mode: 'LIVE', createdAt }, orderBy: { createdAt: 'desc' }, take, include: { sender: { select: { primaryHandle: true, displayName: true, avatarUrl: true } } } });
    for (const p of recv) {
      items.push({ _t: p.createdAt, id: `recv_${p.id}`, kind: 'received', title: `From @${p.sender.primaryHandle}`, subtitle: p.note ?? (p.status === 'CLAIMED' ? 'Claimed' : 'Okxmoney'), amount: signed(p.amount, '+'), status: PAYMENT_STATUS[p.status] ?? 'completed', createdAt: p.createdAt.toISOString(), counterparty: { platform: 'okxmoney', handle: p.sender.primaryHandle, displayName: p.sender.displayName, avatarUrl: p.sender.avatarUrl }, receiptUrl: receipt(p.id) });
    }
  }
  if (want('card')) {
    const tx = await prisma.cardTransaction.findMany({ where: { card: { cardholder: { userId } }, createdAt }, orderBy: { createdAt: 'desc' }, take });
    for (const t of tx) items.push({ _t: t.createdAt, id: t.id, kind: 'card', title: t.merchant, subtitle: t.status === 'DECLINED' ? `Declined${t.declineReason ? `: ${t.declineReason}` : ''}` : `Card · ${t.currency}`, amount: signed(t.amount, t.status === 'REVERSED' ? '+' : '-'), status: CARD_STATUS[t.status] ?? 'completed', createdAt: t.createdAt.toISOString(), receiptUrl: receipt(t.id) });
  }
  if (want('add_money')) {
    const orders = await prisma.onRampOrder.findMany({ where: { userId, status: { not: 'QUOTED' }, createdAt }, orderBy: { createdAt: 'desc' }, take });
    for (const o of orders) items.push({ _t: o.createdAt, id: o.id, kind: 'add_money', title: 'Added money', subtitle: o.method.replace('_', ' '), amount: signed(o.amountUsdc, '+'), status: ONRAMP_STATUS[o.status] ?? 'pending', createdAt: o.createdAt.toISOString(), receiptUrl: receipt(o.id) });
    const deps = await prisma.deposit.findMany({ where: { userId, createdAt }, orderBy: { createdAt: 'desc' }, take });
    for (const d of deps) items.push({ _t: d.createdAt, id: d.id, kind: 'add_money', title: `Deposit from ${d.network.charAt(0).toUpperCase()}${d.network.slice(1)}`, subtitle: `${d.token}`, amount: signed(d.creditedUsdc ?? d.amount, '+'), status: DEPOSIT_STATUS[d.status] ?? 'pending', createdAt: d.createdAt.toISOString(), receiptUrl: receipt(d.id) });
  }
  if (want('cash_out')) {
    const payouts = await prisma.offRampPayout.findMany({ where: { userId, createdAt }, orderBy: { createdAt: 'desc' }, take, include: { beneficiary: { select: { bankName: true, last4: true } } } });
    for (const p of payouts) items.push({ _t: p.createdAt, id: p.id, kind: 'cash_out', title: `Cash out to ${p.beneficiary?.bankName ?? 'bank'}`, subtitle: `${p.receiveAmount.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${p.receiveCurrency}${p.beneficiary ? ` · ••${p.beneficiary.last4}` : ''}`, amount: signed(p.amountUsdc, '-'), status: PAYOUT_STATUS[p.status] ?? 'pending', createdAt: p.createdAt.toISOString(), receiptUrl: receipt(p.id) });
    const wds = await prisma.chainWithdrawal.findMany({ where: { userId, createdAt }, orderBy: { createdAt: 'desc' }, take });
    for (const w of wds) items.push({ _t: w.createdAt, id: w.id, kind: 'cash_out', title: `Sent to wallet ${w.toAddress.slice(0, 6)}…${w.toAddress.slice(-4)}`, subtitle: `${w.token} on ${w.network.charAt(0).toUpperCase()}${w.network.slice(1)}`, amount: signed(w.amount, '-'), status: w.status === 'SENT' ? 'completed' : w.status === 'FAILED' ? 'refunded' : 'pending', createdAt: w.createdAt.toISOString() });
  }

  const q = opts.q?.trim().toLowerCase();
  const filtered = q ? items.filter((i) => `${i.title} ${i.subtitle} ${i.counterparty?.handle ?? ''} ${i.counterparty?.displayName ?? ''}`.toLowerCase().includes(q)) : items;
  filtered.sort((a, b) => b._t.getTime() - a._t.getTime());
  const page = filtered.slice(0, limit);
  const nextCursor = filtered.length > limit ? encodeCursor(page[page.length - 1]!._t) : null;
  return { items: page.map(({ _t, ...rest }) => rest), nextCursor };
}
