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
import { prisma } from '@okxmoney/db';
import { AIRDROP, BETA_MAX_POINTS, BETA_REQUIRED_TASKS, BETA_TASKS, HOME_CHAIN, normalisePostUrl, normaliseHandle, POST_BONUS_POINTS, POST_SUBMISSIONS_PER_DAY, toMicro } from '@okxmoney/shared';
import { isPrismaError } from '../lib/errors';
import { env } from '../env';
import { audit } from '../lib/audit';
import { AppError } from '../lib/errors';
import { avatarFor, createUserWithIdentity } from './users';
import { creditUserFrom } from './ledger';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const HANDLE_RE = /^[a-z0-9._]{3,24}$/;
const RESERVED = new Set(['admin', 'okxmoney', 'okx', 'omy', 'smoney', 'smy', 'support', 'help', 'team', 'official', 'root', 'staff', 'airdrop', 'security', 'mod', 'moderator']);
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

/** $500 of test money for an account made with a social login. Once per account, however often it is called. */
export async function grantBetaCredit(userId: string): Promise<void> {
  requireBeta();
  const had = await prisma.ledgerTransaction.findFirst({ where: { idempotencyKey: { in: [`beta-credit:${userId}`, `demo-credit:${userId}`] } }, select: { id: true } });
  if (had) return;
  await prisma.$transaction((tx) => creditUserFrom(tx, { userId, amount: BETA_STARTING_BALANCE, source: 'ONRAMP_CLEARING', type: 'DEMO_CREDIT', idempotencyKey: `beta-credit:${userId}`, metadata: { reason: 'beta starting balance' } }));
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
    const u = await createUserWithIdentity(tx, { platform: 'okxmoney', platformUserId: `beta-${handle}`, handle, displayName: handle, avatarUrl: avatarFor('okxmoney', handle), followerCount: null, verified: false });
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
  const [deposits, sent, recipients, received, requests, links, payouts, withdrawals, wallets, posts] = await Promise.all([
    prisma.deposit.count({ where: { userId } }),
    prisma.payment.count({ where: { senderId: userId, status: live } }),
    prisma.payment.groupBy({ by: ['toPlatform', 'toHandle'], where: { senderId: userId, status: live } }),
    prisma.payment.count({ where: { recipientId: userId, senderId: { not: userId }, status: { in: ['COMPLETED', 'CLAIMED'] } } }),
    prisma.moneyRequest.count({ where: { requesterId: userId } }),
    prisma.paymentLink.count({ where: { userId } }),
    prisma.offRampPayout.count({ where: { userId } }),
    prisma.chainWithdrawal.count({ where: { userId } }),
    prisma.linkedWallet.count({ where: { userId, address: { startsWith: '0x' } } }),
    prisma.postSubmission.count({ where: { userId, status: { not: 'REJECTED' } } }),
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
  if (posts > 0) done.add('post');
  return done;
}

/** Record newly finished tasks and return the user's task list with points. */
export async function syncTasks(userId: string) {
  requireBeta();
  const done = await doneTasks(userId);
  let have = await prisma.taskCompletion.findMany({ where: { userId } });
  const lost = (['post', 'link_wallet'] as const).filter((id) => !done.has(id) && have.some((h) => h.taskId === id));
  if (lost.length) {
    await prisma.taskCompletion.deleteMany({ where: { userId, taskId: { in: [...lost] } } });
    have = have.filter((h) => !(lost as readonly string[]).includes(h.taskId));
  }
  const haveIds = new Set(have.map((h) => h.taskId));
  const fresh = BETA_TASKS.filter((t) => done.has(t.id) && !haveIds.has(t.id));
  if (fresh.length) {
    await prisma.taskCompletion.createMany({ data: fresh.map((t) => ({ userId, taskId: t.id, points: t.points })), skipDuplicates: true });
  }
  const rows = fresh.length ? await prisma.taskCompletion.findMany({ where: { userId } }) : have;
  const byId = new Map(rows.map((r) => [r.taskId, r]));
  const points = rows.reduce((a, r) => a + r.points, 0);
  const bonusPoints = rows.filter((r) => r.taskId.startsWith('post:')).reduce((a, r) => a + r.points, 0);
  return {
    points,
    bonusPoints,
    maxPoints: BETA_MAX_POINTS,
    eligible: BETA_REQUIRED_TASKS.every((id) => byId.has(id)),
    missing: BETA_REQUIRED_TASKS.filter((id) => !byId.has(id)),
    newlyDone: fresh.map((t) => t.id),
    tasks: BETA_TASKS.map((t) => ({ ...t, done: byId.has(t.id), doneAt: byId.get(t.id)?.createdAt.toISOString() ?? null })),
  };
}

// ---------------------------------------------------------------- post submissions

const submissionView = (s: { id: string; url: string; platform: string; status: string; reviewNote: string | null; createdAt: Date; reviewedAt: Date | null }) => ({
  id: s.id, url: s.url, platform: s.platform, status: s.status, note: s.reviewNote, createdAt: s.createdAt.toISOString(), reviewedAt: s.reviewedAt?.toISOString() ?? null,
  bonus: s.status === 'APPROVED' ? POST_BONUS_POINTS : 0,
});

export async function listSubmissions(userId: string) {
  requireBeta();
  const rows = await prisma.postSubmission.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 200 });
  return { items: rows.map(submissionView), bonusPerPost: POST_BONUS_POINTS, perDay: POST_SUBMISSIONS_PER_DAY };
}

/** Submit a link to a public post about Okxmoney. Unlimited over time, POST_SUBMISSIONS_PER_DAY a day. */
export async function submitPost(userId: string, rawUrl: string, opts: { ip?: string } = {}) {
  requireBeta();
  const n = normalisePostUrl(rawUrl);
  if (!n.ok) throw new AppError(400, 'invalid_post_url', n.reason);
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const today = await prisma.postSubmission.count({ where: { userId, createdAt: { gte: since } } });
  if (today >= POST_SUBMISSIONS_PER_DAY) throw new AppError(429, 'too_many_submissions', `You can submit up to ${POST_SUBMISSIONS_PER_DAY} posts a day. Try again tomorrow.`);
  let row;
  try {
    row = await prisma.postSubmission.create({ data: { userId, url: n.url, platform: n.platform } });
  } catch (err) {
    if (isPrismaError(err, 'P2002')) throw new AppError(409, 'post_already_submitted', 'That post has already been submitted.');
    throw err;
  }
  await audit({ actorId: userId, action: 'beta.post.submit', target: row.id, after: { url: n.url }, ip: opts.ip }).catch(() => undefined);
  await syncTasks(userId);
  return submissionView(row);
}

export async function adminListSubmissions(status?: string, q?: string) {
  const st = (status ?? 'PENDING').toUpperCase();
  const rows = await prisma.postSubmission.findMany({
    where: {
      ...(['PENDING', 'APPROVED', 'REJECTED'].includes(st) ? { status: st as 'PENDING' | 'APPROVED' | 'REJECTED' } : {}),
      ...(q ? { OR: [{ url: { contains: q, mode: 'insensitive' as const } }, { user: { primaryHandle: { contains: q.replace(/^@/, '').toLowerCase() } } }] } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: 200,
    include: { user: { select: { primaryHandle: true } } },
  });
  return { items: rows.map((r) => ({ ...submissionView(r), handle: r.user.primaryHandle })) };
}

/** Approve (adds the bonus) or reject (removes it; the post task too if nothing else is left). */
export async function reviewSubmission(actorId: string, id: string, status: 'APPROVED' | 'REJECTED', reason: string) {
  const before = await prisma.postSubmission.findUnique({ where: { id } });
  if (!before) throw new AppError(404, 'not_found', 'Submission not found.');
  const row = await prisma.$transaction(async (tx) => {
    const r = await tx.postSubmission.update({ where: { id }, data: { status, reviewNote: reason, reviewedById: actorId, reviewedAt: new Date() } });
    const taskId = `post:${id}`;
    if (status === 'APPROVED') {
      await tx.taskCompletion.upsert({ where: { userId_taskId: { userId: r.userId, taskId } }, create: { userId: r.userId, taskId, points: POST_BONUS_POINTS }, update: {} });
    } else {
      await tx.taskCompletion.deleteMany({ where: { userId: r.userId, taskId } });
    }
    return r;
  });
  await audit({ actorId, action: `admin.beta.post.${status.toLowerCase()}`, target: id, reason, before: { status: before.status }, after: { status } });
  if (env.PAPER_MODE) await syncTasks(row.userId);
  return submissionView(row);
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
  const users = await prisma.user.findMany({ where: { id: { in: top.map((t) => t.userId) } }, select: { id: true, primaryHandle: true, avatarUrl: true, linkedWallets: { where: { address: { startsWith: '0x' } }, select: { id: true }, take: 1 }, taskCompletions: { where: { taskId: 'post' }, select: { id: true }, take: 1 } } });
  const byId = new Map(users.map((u) => [u.id, u]));
  const items = top.map((t, i) => {
    const u = byId.get(t.userId);
    return { rank: i + 1, handle: u?.primaryHandle ?? 'unknown', avatarUrl: u?.avatarUrl ?? null, points: t.points, eligible: Boolean(u?.linkedWallets.length && u?.taskCompletions.length), you: t.userId === userId };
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
  let fundedUsd: string | null = null;
  if (fundAddress) {
    try {
      const { usdcBalanceOf } = await import('./rails/fundBalance');
      fundedUsd = await usdcBalanceOf(fundAddress);
    } catch { fundedUsd = null; }
  }
  return {
    poolUsd: AIRDROP.poolUsd,
    winners: AIRDROP.winners,
    perWinnerUsd: AIRDROP.perWinnerUsd,
    source: AIRDROP.source,
    maxPoints: BETA_MAX_POINTS,
    endsAt: (process.env.AIRDROP_ENDS_AT ?? '').trim() || null,
    fund: fundAddress ? { address: fundAddress, network: HOME_CHAIN.id, networkName: HOME_CHAIN.name, fundedUsd, explorerUrl: HOME_CHAIN.explorerAddress.replace('{address}', fundAddress) } : null,
    beta: env.PAPER_MODE,
  };
}
