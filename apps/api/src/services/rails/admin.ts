/** Admin read models and mutations. Every mutation writes an AuditLog row with before/after. */
import { prisma, type Prisma, type RiskStatus, type UserStatus } from '@okxmoney/db';
import { providers } from '../../lib/providers';
import { AppError } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { notify, pushRealtime } from '../../lib/events';
import { NETWORK_IDS } from '@okxmoney/shared';
import { reconcile } from '../ledger';
import { refundEscrow } from '../escrow';
import { jsonSafe, usd } from './common';
import { serializeDeposit, serializeRecovery } from './deposits';
import { countWithdrawalsToReview } from './withdrawals';
import { failPayout, retryPayout, serializePayout } from './offramp';

const take = (n?: number) => Math.min(Math.max(n ?? 50, 1), 200);

export async function overview() {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const [users, volumeAll, volume30, escrow, fees, burns, deposits, payoutsProcessing, risk, recon, accounts, reviewWithdrawals, strandedDeposits] = await Promise.all([
    prisma.user.count({ where: { deletedAt: null } }),
    prisma.payment.aggregate({ where: { mode: 'LIVE', status: { in: ['COMPLETED', 'CLAIMED', 'PENDING_CLAIM'] } }, _sum: { amount: true }, _count: true }),
    prisma.payment.aggregate({ where: { mode: 'LIVE', status: { in: ['COMPLETED', 'CLAIMED', 'PENDING_CLAIM'] }, createdAt: { gte: since } }, _sum: { amount: true }, _count: true }),
    prisma.escrow.aggregate({ where: { status: 'PENDING', mode: 'LIVE' }, _sum: { amount: true }, _count: true }),
    prisma.feeDistribution.aggregate({ _sum: { feeAmount: true, burn: true, holderRewards: true, ops: true } }),
    prisma.burnRecord.aggregate({ _sum: { usdSpent: true, tokensBurned: true } }),
    prisma.deposit.groupBy({ by: ['status'], _count: true }),
    prisma.offRampPayout.count({ where: { status: 'PROCESSING' } }),
    prisma.riskFlag.count({ where: { status: 'OPEN' } }),
    prisma.reconciliationRun.findFirst({ orderBy: { createdAt: 'desc' } }),
    prisma.ledgerAccount.findMany({ where: { userId: null, mode: 'LIVE' }, select: { type: true, balance: true } }),
    countWithdrawalsToReview(),
    prisma.deposit.count({ where: { status: { in: ['DETECTED', 'CONFIRMING'] }, network: { notIn: NETWORK_IDS } } }),
  ]);
  return {
    users,
    volume: { total: usd(volumeAll._sum.amount ?? 0n), count: volumeAll._count, last30d: usd(volume30._sum.amount ?? 0n), last30dCount: volume30._count },
    activeEscrow: { total: usd(escrow._sum.amount ?? 0n), count: escrow._count },
    fees: { collected: usd(fees._sum.feeAmount ?? 0n), burn: usd(fees._sum.burn ?? 0n), holderRewards: usd(fees._sum.holderRewards ?? 0n), ops: usd(fees._sum.ops ?? 0n) },
    burn: { usdSpent: usd(burns._sum.usdSpent ?? 0n), tokensBurned: (burns._sum.tokensBurned ?? 0n).toString() },
    deposits: Object.fromEntries(deposits.map((d) => [d.status.toLowerCase(), d._count])),
    payoutsProcessing,
    openRiskFlags: risk,
    reconciliation: recon ? { ok: recon.ok, drift: usd(recon.drift, 6), at: recon.createdAt.toISOString() } : null,
    alerts: [
      ...(reviewWithdrawals ? [`${reviewWithdrawals} withdrawal(s) were signed on a network we no longer use. Check each one on its explorer and settle it in Cash-outs.`] : []),
      ...(strandedDeposits ? [`${strandedDeposits} deposit(s) on a network we no longer use were never fully confirmed, so they were not credited. Check them in Deposits.`] : []),
    ],
    systemAccounts: Object.fromEntries(accounts.map((a) => [a.type, usd(a.balance)])),
    providers: providers.health().map((h) => ({ name: h.name, ok: h.ok, disabled: h.disabled })),
  };
}

// ---------------------------------------------------------------- ledger

export async function ledgerTransactions(q?: string, limit?: number) {
  const where: Prisma.LedgerTransactionWhereInput = q
    ? { OR: [{ id: q }, { type: { contains: q, mode: 'insensitive' } }, { idempotencyKey: { contains: q } }, { entries: { some: { account: { userId: q } } } }] }
    : {};
  const rows = await prisma.ledgerTransaction.findMany({ where, orderBy: { createdAt: 'desc' }, take: take(limit), include: { entries: { include: { account: { select: { type: true, userId: true, mode: true } } } } } });
  return rows.map((t) => {
    const debits = t.entries.filter((e) => e.direction === 'DEBIT').reduce((s, e) => s + e.amount, 0n);
    const credits = t.entries.filter((e) => e.direction === 'CREDIT').reduce((s, e) => s + e.amount, 0n);
    return {
      id: t.id, type: t.type, mode: t.mode, idempotencyKey: t.idempotencyKey, metadata: t.metadata, createdAt: t.createdAt.toISOString(),
      balanced: debits === credits, total: usd(debits, 6),
      entries: t.entries.map((e) => ({ id: e.id, accountId: e.accountId, accountType: e.account.type, userId: e.account.userId, direction: e.direction, amount: usd(e.amount, 6) })),
    };
  });
}

export async function ledgerAccounts() {
  const [system, byType, topUsers] = await Promise.all([
    prisma.ledgerAccount.findMany({ where: { userId: null }, orderBy: [{ mode: 'asc' }, { type: 'asc' }] }),
    prisma.ledgerAccount.groupBy({ by: ['type', 'mode'], _sum: { balance: true }, _count: true }),
    prisma.ledgerAccount.findMany({ where: { type: 'USER', mode: 'LIVE' }, orderBy: { balance: 'desc' }, take: 25, include: { user: { select: { primaryHandle: true } } } }),
  ]);
  return {
    system: system.map((a) => ({ id: a.id, type: a.type, mode: a.mode, balance: usd(a.balance, 6), allowNegative: a.allowNegative })),
    totals: byType.map((r) => ({ type: r.type, mode: r.mode, accounts: r._count, balance: usd(r._sum.balance ?? 0n, 6) })),
    topUsers: topUsers.map((a) => ({ id: a.id, userId: a.userId, handle: a.user?.primaryHandle ?? null, balance: usd(a.balance) })),
  };
}

export async function reconciliationRuns() {
  const runs = await prisma.reconciliationRun.findMany({ orderBy: { createdAt: 'desc' }, take: 30 });
  return runs.map((r) => ({ id: r.id, ok: r.ok, drift: usd(r.drift, 6), details: r.details, createdAt: r.createdAt.toISOString() }));
}

export async function runReconcile(actorId: string, reason: string) {
  const r = await reconcile();
  await audit({ actorId, action: 'admin.ledger.reconcile', reason, after: { ok: r.ok, drift: r.drift.toString() } });
  return { ok: r.ok, drift: usd(r.drift, 6), details: jsonSafe(r.details) };
}

// ---------------------------------------------------------------- escrow

export async function escrows(status = 'PENDING') {
  const rows = await prisma.escrow.findMany({ where: { status: status as 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 200, include: { sender: { select: { primaryHandle: true } } } });
  const now = Date.now();
  return rows.map((e) => ({
    id: e.id, sender: e.sender.primaryHandle, senderId: e.senderId, platform: e.platform, handle: e.handleNormalised, amount: usd(e.amount), fee: usd(e.feeAmount),
    status: e.status.toLowerCase(), mode: e.mode, ageDays: Math.floor((now - e.createdAt.getTime()) / 86_400_000), expiresAt: e.expiresAt.toISOString(),
    remindersSent: e.remindersSent, createdAt: e.createdAt.toISOString(),
  }));
}

/** Force-refund one escrow via the API-CORE escrow service (locked, exactly-once, full refund). */
export async function forceRefundEscrow(actorId: string, escrowId: string, reason: string, ip?: string) {
  const before = await prisma.escrow.findUnique({ where: { id: escrowId } });
  if (!before) throw new AppError(404, 'not_found', 'Escrow not found.');
  if (before.status !== 'PENDING') throw new AppError(409, 'escrow_not_pending', `Escrow is ${before.status.toLowerCase()}.`);
  const r = await refundEscrow(escrowId, 'admin', { actorId, ip });
  if (!r.refunded) throw new AppError(409, 'escrow_not_pending', `Escrow is ${r.status.toLowerCase()}.`);
  await audit({ actorId, action: 'admin.escrow.refund', target: escrowId, reason, before: { status: before.status }, after: { status: r.status }, ip });
  return { id: escrowId, status: r.status.toLowerCase() };
}

// ---------------------------------------------------------------- payments

export async function payments(q?: string) {
  const where: Prisma.PaymentWhereInput = q
    ? { OR: [{ id: q }, { toHandle: { contains: q.replace(/^@/, ''), mode: 'insensitive' } }, { sender: { primaryHandle: { contains: q.replace(/^@/, ''), mode: 'insensitive' } } }] }
    : {};
  const rows = await prisma.payment.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100, include: { sender: { select: { primaryHandle: true } }, recipient: { select: { primaryHandle: true } } } });
  return rows.map((p) => ({
    id: p.id, type: p.type, status: p.status.toLowerCase(), mode: p.mode, amount: usd(p.amount), fee: usd(p.fee), sender: p.sender.primaryHandle,
    recipient: p.recipient?.primaryHandle ?? null, to: { platform: p.toPlatform, handle: p.toHandle }, escrowId: p.escrowId, ledgerTxId: p.ledgerTxId, createdAt: p.createdAt.toISOString(),
  }));
}

// ---------------------------------------------------------------- providers

function kindOf(name: string): string {
  const n = name.toLowerCase();
  if (n.includes('onramp') || ['stripe', 'coinbase', 'moonpay', 'transak'].some((k) => n.includes(k))) return 'onramp';
  if (n.includes('offramp') || ['yellowcard', 'bridge'].some((k) => n.includes(k))) return 'offramp';
  if (n.startsWith('chain') || n.includes('swap') || n.includes('gas') || n.includes('address')) return 'chain';
  if (n.includes('card') || n.includes('stablecard')) return 'card';
  if (n.includes('kyc') || n.includes('sumsub') || n.includes('persona')) return 'kyc';
  if (n.includes('resolver') || n.includes('oauth')) return 'social';
  if (n.includes('buyback') || n.includes('token')) return 'token';
  return 'other';
}

export async function providerHealth() {
  const [health, states] = await Promise.all([Promise.resolve(providers.health()), prisma.providerState.findMany()]);
  const stateBy = new Map(states.map((s) => [s.name, s]));
  return health.map((h) => {
    const s = stateBy.get(h.name);
    return { name: h.name, kind: s?.kind ?? kindOf(h.name), ok: h.ok, latencyMs: h.latencyMs, errorRate: h.errorRate, lastSuccessAt: h.lastSuccessAt?.toISOString() ?? s?.lastSuccessAt?.toISOString() ?? null, disabled: h.disabled || Boolean(s?.disabled), updatedAt: s?.updatedAt.toISOString() ?? null };
  });
}

/** Persist the in-memory health snapshot (worker / admin call) and re-apply persisted disabled switches. */
export async function syncProviderStates() {
  const states = await prisma.providerState.findMany({ where: { disabled: true } });
  const health = providers.health();
  // Rows of removed providers (e.g. watchers of retired networks) stay in the table but are ignored.
  for (const s of states) if (health.some((h) => h.name === s.name)) providers.setDisabled(s.name, true);
  for (const h of health) {
    await prisma.providerState.upsert({
      where: { name: h.name },
      update: { latencyMs: h.latencyMs, lastSuccessAt: h.lastSuccessAt ?? undefined },
      create: { name: h.name, kind: kindOf(h.name), disabled: h.disabled, latencyMs: h.latencyMs, lastSuccessAt: h.lastSuccessAt },
    });
  }
}

export async function toggleProvider(actorId: string, name: string, disabled: boolean | undefined, reason: string) {
  const known = providers.health().find((h) => h.name === name);
  if (!known) throw new AppError(404, 'not_found', 'Unknown provider.');
  const next = disabled ?? !known.disabled;
  providers.setDisabled(name, next);
  const state = await prisma.providerState.upsert({ where: { name }, update: { disabled: next }, create: { name, kind: kindOf(name), disabled: next } });
  await audit({ actorId, action: 'admin.provider.toggle', target: name, reason, before: { disabled: known.disabled }, after: { disabled: next } });
  return { name, disabled: state.disabled };
}

// ---------------------------------------------------------------- deposits, recoveries, payouts, kyc

export async function deposits(status?: string) {
  const where: Prisma.DepositWhereInput = status === 'stuck'
    ? { status: { in: ['DETECTED', 'CONFIRMING'] }, createdAt: { lte: new Date(Date.now() - 60 * 60 * 1000) } }
    : status ? { status: status.toUpperCase() as 'CREDITED' } : {};
  const rows = await prisma.deposit.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 });
  return rows.map((d) => serializeDeposit(d));
}

export async function recoveries(status?: string) {
  const rows = await prisma.depositRecovery.findMany({ where: status ? { status: status.toUpperCase() as 'OPEN' } : {}, orderBy: { createdAt: 'desc' }, take: 200 });
  return rows.map((r) => serializeRecovery(r));
}

export async function updateRecovery(actorId: string, id: string, input: { status?: 'OPEN' | 'INVESTIGATING' | 'RECOVERED' | 'REJECTED'; fee?: bigint | null; notes?: string }, reason: string) {
  const before = await prisma.depositRecovery.findUnique({ where: { id } });
  if (!before) throw new AppError(404, 'not_found', 'Recovery ticket not found.');
  const after = await prisma.depositRecovery.update({ where: { id }, data: { status: input.status, fee: input.fee === undefined ? undefined : input.fee, notes: input.notes } });
  await audit({ actorId, action: 'admin.recovery.update', target: id, reason, before: serializeRecovery(before), after: serializeRecovery(after) });
  return serializeRecovery(after);
}

export async function payouts(status?: string) {
  const rows = await prisma.offRampPayout.findMany({ where: status ? { status: status.toUpperCase() as 'PROCESSING' } : {}, orderBy: { createdAt: 'desc' }, take: 200, include: { beneficiary: true, user: { select: { primaryHandle: true } } } });
  return rows.map((p) => ({ ...serializePayout(p), userId: p.userId, user: p.user.primaryHandle, providerPayoutId: p.providerPayoutId }));
}

export async function adminRetryPayout(actorId: string, id: string, reason: string) {
  const before = await prisma.offRampPayout.findUnique({ where: { id } });
  if (!before) throw new AppError(404, 'not_found', 'Payout not found.');
  const after = await retryPayout(id);
  await audit({ actorId, action: 'admin.payout.retry', target: id, reason, before: { status: before.status }, after: { status: after.status } });
  return serializePayout(after);
}

export async function adminFailPayout(actorId: string, id: string, reason: string) {
  const before = await prisma.offRampPayout.findUnique({ where: { id } });
  if (!before) throw new AppError(404, 'not_found', 'Payout not found.');
  if (before.status === 'REFUNDED') throw new AppError(409, 'already_refunded', 'Already refunded.');
  await failPayout(id, `Marked failed by support: ${reason}`.slice(0, 200));
  const after = await prisma.offRampPayout.findUniqueOrThrow({ where: { id }, include: { beneficiary: true } });
  await audit({ actorId, action: 'admin.payout.fail', target: id, reason, before: { status: before.status }, after: { status: after.status } });
  return serializePayout(after);
}

export async function kycCases(status?: string) {
  const rows = await prisma.kycCase.findMany({ where: status ? { status: status.toUpperCase() as 'PENDING' } : {}, orderBy: { createdAt: 'desc' }, take: 200, include: { user: { select: { primaryHandle: true, kycLevel: true } } } });
  return rows.map((c) => ({ id: c.id, userId: c.userId, user: c.user.primaryHandle, userKycLevel: c.user.kycLevel, provider: c.provider, status: c.status.toLowerCase(), level: c.level, reason: c.reason, createdAt: c.createdAt.toISOString() }));
}

// ---------------------------------------------------------------- risk + users

export async function riskFlags(status?: string) {
  const rows = await prisma.riskFlag.findMany({ where: status ? { status: status.toUpperCase() as RiskStatus } : {}, orderBy: [{ status: 'asc' }, { severity: 'desc' }, { createdAt: 'desc' }], take: 200, include: { user: { select: { primaryHandle: true, status: true } } } });
  return rows.map((f) => ({ id: f.id, userId: f.userId, user: f.user.primaryHandle, userStatus: f.user.status, kind: f.kind, severity: f.severity, details: f.details, status: f.status.toLowerCase(), createdAt: f.createdAt.toISOString(), updatedAt: f.updatedAt.toISOString() }));
}

const RISK_ACTION: Record<'warn' | 'limit' | 'freeze' | 'clear', { flag: RiskStatus; user: UserStatus | null }> = {
  warn: { flag: 'WARNED', user: null },
  limit: { flag: 'LIMITED', user: 'LIMITED' },
  freeze: { flag: 'FROZEN', user: 'FROZEN' },
  clear: { flag: 'CLEARED', user: 'ACTIVE' },
};

export async function riskAction(actorId: string, flagId: string, action: 'warn' | 'limit' | 'freeze' | 'clear', reason: string) {
  const flag = await prisma.riskFlag.findUnique({ where: { id: flagId }, include: { user: { select: { id: true, status: true } } } });
  if (!flag) throw new AppError(404, 'not_found', 'Risk flag not found.');
  const a = RISK_ACTION[action];
  // "clear" only re-activates the user when no other unresolved flag keeps them limited/frozen.
  let userStatus = a.user;
  if (action === 'clear') {
    const others = await prisma.riskFlag.count({ where: { userId: flag.userId, id: { not: flag.id }, status: { in: ['LIMITED', 'FROZEN'] } } });
    if (others > 0 || flag.user.status === 'DELETED') userStatus = null;
  }
  await prisma.$transaction(async (tx) => {
    await tx.riskFlag.update({ where: { id: flagId }, data: { status: a.flag } });
    if (userStatus && userStatus !== flag.user.status) await tx.user.update({ where: { id: flag.userId }, data: { status: userStatus } });
  });
  if (action === 'warn') await notify(flag.userId, 'claim.opened', 'Account notice', 'We noticed unusual activity on your account. Contact support if this was not you.', { riskFlagId: flagId }).catch(() => undefined);
  await audit({ actorId, action: `admin.risk.${action}`, target: flagId, reason, before: { flag: flag.status, user: flag.user.status }, after: { flag: a.flag, user: userStatus ?? flag.user.status } });
  return { id: flagId, status: a.flag.toLowerCase(), userStatus: userStatus ?? flag.user.status };
}

export async function users(q?: string) {
  const h = q?.replace(/^@/, '').trim();
  const where: Prisma.UserWhereInput = h
    ? { OR: [{ id: h }, { primaryHandle: { contains: h, mode: 'insensitive' } }, { displayName: { contains: h, mode: 'insensitive' } }, { email: { contains: h, mode: 'insensitive' } }, { identities: { some: { handleNormalised: { contains: h.toLowerCase() } } } }] }
    : {};
  const rows = await prisma.user.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100, include: { identities: { select: { platform: true, handle: true, verified: true } }, ledgerAccounts: { where: { type: 'USER', mode: 'LIVE' }, select: { balance: true } }, _count: { select: { riskFlags: true, paymentsSent: true } } } });
  return rows.map((u) => ({
    id: u.id, handle: u.primaryHandle, displayName: u.displayName, avatarUrl: u.avatarUrl, role: u.role, status: u.status, kycLevel: u.kycLevel, tier: u.tier, country: u.country,
    balance: usd(u.ledgerAccounts[0]?.balance ?? 0n), identities: u.identities, riskFlags: u._count.riskFlags, paymentsSent: u._count.paymentsSent, createdAt: u.createdAt.toISOString(),
  }));
}

export async function setUserStatus(actorId: string, userId: string, status: UserStatus, reason: string) {
  const before = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, status: true, role: true } });
  if (!before) throw new AppError(404, 'not_found', 'User not found.');
  if (before.status === 'DELETED') throw new AppError(409, 'user_deleted', 'This account was deleted.');
  if (userId === actorId && status !== 'ACTIVE') throw new AppError(400, 'self_action', 'You cannot freeze or limit your own account.');
  const after = await prisma.user.update({ where: { id: userId }, data: { status } });
  if (status === 'FROZEN') await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit({ actorId, action: `admin.user.${status === 'FROZEN' ? 'freeze' : status === 'LIMITED' ? 'limit' : 'unfreeze'}`, target: userId, reason, before: { status: before.status }, after: { status: after.status } });
  await pushRealtime(userId, { type: 'notification', notification: { type: 'account.status', title: 'Account update', body: `Your account status is now ${status.toLowerCase()}.` } }).catch(() => undefined);
  return { id: userId, status: after.status };
}

export async function apiKeys() {
  const rows = await prisma.apiKey.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { user: { select: { primaryHandle: true } } } });
  return rows.map((k) => ({ id: k.id, user: k.user.primaryHandle, userId: k.userId, name: k.name, prefix: k.prefix, scopes: k.scopes, mode: k.mode, usageCount: k.usageCount, lastUsedAt: k.lastUsedAt?.toISOString() ?? null, revokedAt: k.revokedAt?.toISOString() ?? null, createdAt: k.createdAt.toISOString() }));
}

export async function webhooks() {
  const rows = await prisma.webhook.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { user: { select: { primaryHandle: true } }, _count: { select: { deliveries: true } } } });
  const failed = await prisma.webhookDelivery.groupBy({ by: ['webhookId'], where: { status: 'FAILED' }, _count: true });
  const failedBy = new Map(failed.map((f) => [f.webhookId, f._count]));
  return rows.map((w) => ({ id: w.id, user: w.user.primaryHandle, userId: w.userId, url: w.url, events: w.events, mode: w.mode, active: w.active, deliveries: w._count.deliveries, failedDeliveries: failedBy.get(w.id) ?? 0, createdAt: w.createdAt.toISOString() }));
}

export async function auditLog(q?: { actorId?: string; action?: string; target?: string; limit?: number }) {
  const rows = await prisma.auditLog.findMany({
    where: { ...(q?.actorId ? { actorId: q.actorId } : {}), ...(q?.action ? { action: { contains: q.action } } : {}), ...(q?.target ? { target: q.target } : {}) },
    orderBy: { createdAt: 'desc' }, take: take(q?.limit ?? 100),
  });
  const actorIds = [...new Set(rows.map((r) => r.actorId).filter(Boolean))] as string[];
  const actors = await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, primaryHandle: true } });
  const handleBy = new Map(actors.map((a) => [a.id, a.primaryHandle]));
  return rows.map((r) => ({ id: r.id, actorId: r.actorId, actor: r.actorId ? handleBy.get(r.actorId) ?? null : 'system', action: r.action, target: r.target, reason: r.reason, before: r.before, after: r.after, ip: r.ip, createdAt: r.createdAt.toISOString() }));
}

export async function findUserId(input: { userId?: string; handle?: string }): Promise<string> {
  if (input.userId) {
    const u = await prisma.user.findUnique({ where: { id: input.userId }, select: { id: true } });
    if (u) return u.id;
  }
  if (input.handle) {
    const h = input.handle.replace(/^@/, '').toLowerCase();
    const u = await prisma.user.findFirst({ where: { primaryHandle: { equals: h, mode: 'insensitive' } }, select: { id: true } });
    if (u) return u.id;
  }
  throw new AppError(404, 'not_found', 'User not found.');
}
