/**
 * Public beta (paper mode): username + passcode accounts with test money, tasks that earn points,
 * and the airdrop leaderboard those points compete on.
 *
 * Tasks are worked out from what the user has actually done (payments, requests, links...), so no
 * other service has to report them. Each task is recorded once, the first time it is seen done;
 * ties on the leaderboard go to whoever got there first.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { prisma } from '@smoney/db';
import { AIRDROP, BETA_MAX_POINTS, BETA_TASKS, getChain, normaliseHandle, toMicro } from '@smoney/shared';
import { env } from '../env';
import { audit } from '../lib/audit';
import { AppError } from '../lib/errors';
import { avatarFor, createUserWithIdentity } from './users';
import { creditUserFrom } from './ledger';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const HANDLE_RE = /^[a-z0-9._]{3,24}$/;
const RESERVED = new Set(['admin', 'smoney', 'smy', 'support', 'help', 'team', 'official', 'root', 'staff', 'airdrop', 'security', 'mod', 'moderator']);
export const BETA_STARTING_BALANCE = toMicro('500');

function requireBeta() {
  if (!env.PAPER_MODE) throw new AppError(404, 'not_found', 'The beta has ended.');
}

async function hashPasscode(passcode: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(passcode, salt, 32);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function checkPasscode(passcode: string, stored: string | null): Promise<boolean> {
  const [kind, saltHex, keyHex] = (stored ?? 'scrypt$00$00').split('$');
  if (kind !== 'scrypt' || !saltHex || !keyHex) return false;
  const want = Buffer.from(keyHex, 'hex');
  const got = await scrypt(passcode, Buffer.from(saltHex, 'hex'), want.length || 32);
  return want.length === got.length && timingSafeEqual(want, got);
}

function validate(rawHandle: string, passcode: string) {
  const handle = normaliseHandle(rawHandle);
  if (!HANDLE_RE.test(handle)) throw new AppError(400, 'validation_error', 'Usernames are 3-24 letters, numbers, dots or underscores.');
  if (passcode.length < 6) throw new AppError(400, 'validation_error', 'Your passcode needs at least 6 characters.');
  return handle;
}

/** New beta account with $500 test money. */
export async function betaJoin(rawHandle: string, passcode: string, opts: { ip?: string } = {}) {
  requireBeta();
  const handle = validate(rawHandle, passcode);
  if (RESERVED.has(handle)) throw new AppError(409, 'handle_taken', 'That username is taken. Try another.');
  const taken = await prisma.user.findUnique({ where: { primaryHandle: handle }, select: { id: true } });
  if (taken) throw new AppError(409, 'handle_taken', 'That username is taken. Try another, or log in if it is yours.');
  const passHash = await hashPasscode(passcode);
  const user = await prisma.$transaction(async (tx) => {
    const u = await createUserWithIdentity(tx, { platform: 'smoney', platformUserId: `beta-${handle}`, handle, displayName: handle, avatarUrl: avatarFor('smoney', handle), followerCount: null, verified: false });
    if (u.primaryHandle !== handle) throw new AppError(409, 'handle_taken', 'That username is taken. Try another.');
    await tx.user.update({ where: { id: u.id }, data: { betaPasscodeHash: passHash } });
    await creditUserFrom(tx, { userId: u.id, amount: BETA_STARTING_BALANCE, source: 'ONRAMP_CLEARING', type: 'DEMO_CREDIT', idempotencyKey: `beta-credit:${u.id}`, metadata: { reason: 'beta starting balance' } });
    return u;
  });
  await audit({ actorId: user.id, action: 'user.signup.beta', ip: opts.ip }).catch(() => undefined);
  return user;
}

export async function betaLogin(rawHandle: string, passcode: string, opts: { ip?: string } = {}) {
  requireBeta();
  const handle = normaliseHandle(rawHandle);
  const user = await prisma.user.findUnique({ where: { primaryHandle: handle } });
  const ok = await checkPasscode(passcode, user?.betaPasscodeHash ?? null);
  if (!user || !ok || user.status === 'DELETED') throw new AppError(401, 'invalid_login', 'Wrong username or passcode.');
  if (user.status === 'FROZEN') throw new AppError(403, 'account_frozen', 'This account is frozen.');
  await audit({ actorId: user.id, action: 'user.login.beta', ip: opts.ip }).catch(() => undefined);
  return user;
}

// ---------------------------------------------------------------- tasks

/** Which tasks this user has done, from their real activity. */
async function doneTasks(userId: string): Promise<Set<string>> {
  const live = { notIn: ['FAILED', 'CANCELLED'] as ('FAILED' | 'CANCELLED')[] };
  const [deposits, sent, recipients, received, requests, links, payouts, withdrawals, wallets] = await Promise.all([
    prisma.deposit.count({ where: { userId } }),
    prisma.payment.count({ where: { senderId: userId, status: live } }),
    prisma.payment.groupBy({ by: ['toPlatform', 'toHandle'], where: { senderId: userId, status: live } }),
    prisma.payment.count({ where: { recipientId: userId, senderId: { not: userId }, status: { in: ['COMPLETED', 'CLAIMED'] } } }),
    prisma.moneyRequest.count({ where: { requesterId: userId } }),
    prisma.paymentLink.count({ where: { userId } }),
    prisma.offRampPayout.count({ where: { userId } }),
    prisma.chainWithdrawal.count({ where: { userId } }),
    prisma.linkedWallet.count({ where: { userId } }),
  ]);
  const done = new Set<string>(['join']);
  if (deposits > 0) done.add('add_money');
  if (sent > 0) done.add('first_send');
  if (recipients.length >= 3) done.add('three_people');
  if (received > 0) done.add('get_paid');
  if (requests > 0) done.add('request');
  if (links > 0) done.add('pay_link');
  if (payouts + withdrawals > 0) done.add('cash_out');
  if (wallets > 0) done.add('link_wallet');
  return done;
}

/** Record newly finished tasks and return the user's task list with points. */
export async function syncTasks(userId: string) {
  requireBeta();
  const done = await doneTasks(userId);
  const have = await prisma.taskCompletion.findMany({ where: { userId } });
  const haveIds = new Set(have.map((h) => h.taskId));
  const fresh = BETA_TASKS.filter((t) => done.has(t.id) && !haveIds.has(t.id));
  if (fresh.length) {
    await prisma.taskCompletion.createMany({ data: fresh.map((t) => ({ userId, taskId: t.id, points: t.points })), skipDuplicates: true });
  }
  const rows = fresh.length ? await prisma.taskCompletion.findMany({ where: { userId } }) : have;
  const byId = new Map(rows.map((r) => [r.taskId, r]));
  const points = rows.reduce((a, r) => a + r.points, 0);
  return {
    points,
    maxPoints: BETA_MAX_POINTS,
    eligible: byId.has('link_wallet'),
    newlyDone: fresh.map((t) => t.id),
    tasks: BETA_TASKS.map((t) => ({ ...t, done: byId.has(t.id), doneAt: byId.get(t.id)?.createdAt.toISOString() ?? null })),
  };
}

// ---------------------------------------------------------------- leaderboard + airdrop

interface Row { userId: string; points: number; reachedAt: Date }

async function standings(limit: number): Promise<Row[]> {
  return prisma.$queryRaw<Row[]>`
    SELECT t."userId", SUM(t."points")::int AS "points", MAX(t."createdAt") AS "reachedAt"
    FROM "TaskCompletion" t JOIN "User" u ON u."id" = t."userId" AND u."status" = 'ACTIVE'
    GROUP BY t."userId"
    ORDER BY SUM(t."points") DESC, MAX(t."createdAt") ASC
    LIMIT ${limit}`;
}

export async function leaderboard(userId?: string) {
  requireBeta();
  if (userId) await syncTasks(userId);
  const top = await standings(AIRDROP.winners);
  const users = await prisma.user.findMany({ where: { id: { in: top.map((t) => t.userId) } }, select: { id: true, primaryHandle: true, avatarUrl: true, linkedWallets: { select: { id: true }, take: 1 } } });
  const byId = new Map(users.map((u) => [u.id, u]));
  const items = top.map((t, i) => {
    const u = byId.get(t.userId);
    return { rank: i + 1, handle: u?.primaryHandle ?? 'unknown', avatarUrl: u?.avatarUrl ?? null, points: t.points, eligible: Boolean(u?.linkedWallets.length), you: t.userId === userId };
  });
  let you: { rank: number; points: number } | null = null;
  if (userId) {
    const mine = await prisma.$queryRaw<{ points: number; reachedAt: Date }[]>`
      SELECT COALESCE(SUM("points"),0)::int AS "points", MAX("createdAt") AS "reachedAt" FROM "TaskCompletion" WHERE "userId" = ${userId}`;
    const m = mine[0];
    if (m && m.points > 0) {
      const ahead = await prisma.$queryRaw<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM (
          SELECT t."userId", SUM(t."points") AS p, MAX(t."createdAt") AS r
          FROM "TaskCompletion" t JOIN "User" u ON u."id" = t."userId" AND u."status" = 'ACTIVE' GROUP BY t."userId"
        ) s WHERE s.p > ${m.points} OR (s.p = ${m.points} AND s.r < ${m.reachedAt})`;
      you = { rank: (ahead[0]?.n ?? 0) + 1, points: m.points };
    }
  }
  const participants = await prisma.taskCompletion.groupBy({ by: ['userId'], where: { user: { status: 'ACTIVE' } } }).then((g) => g.length);
  return { items, you, participants };
}

/** Pool, rules and where the money comes from. The funding wallet is shown only when configured. */
export async function airdropInfo() {
  const raw = (process.env.AIRDROP_FUND_ADDRESS ?? '').trim();
  const fundAddress = /^0x[0-9a-fA-F]{40}$/.test(raw) ? raw : null;
  const network = (process.env.AIRDROP_FUND_NETWORK ?? '').trim() || 'hyperliquid';
  let fundedUsd: string | null = null;
  if (fundAddress) {
    try {
      const { usdcBalanceOf } = await import('./rails/fundBalance');
      fundedUsd = await usdcBalanceOf(network, fundAddress);
    } catch { fundedUsd = null; }
  }
  return {
    poolUsd: AIRDROP.poolUsd,
    winners: AIRDROP.winners,
    perWinnerUsd: AIRDROP.perWinnerUsd,
    source: AIRDROP.source,
    maxPoints: BETA_MAX_POINTS,
    endsAt: (process.env.AIRDROP_ENDS_AT ?? '').trim() || null,
    fund: fundAddress ? { address: fundAddress, network, networkName: getChain(network)?.name ?? network, fundedUsd, explorerUrl: getChain(network)?.explorerAddress.replace('{address}', fundAddress) ?? null } : null,
    beta: env.PAPER_MODE,
  };
}
