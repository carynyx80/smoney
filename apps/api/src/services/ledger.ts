/**
 * Double-entry ledger. All amounts are bigint micro-USDC.
 *
 * Convention: every account is credit-normal (balance = credits - debits). Accounts that represent
 * money entering/leaving the system (clearing, company float, chain deposits, card funding) have
 * `allowNegative: true`; every other account (USER, ESCROW, fee buckets) can never go below zero.
 *
 * Guarantees enforced here:
 *  - sum(debits) === sum(credits) for every transaction (checked before any write);
 *  - all touched accounts are locked with SELECT ... FOR UPDATE (sorted ids, no deadlocks);
 *  - cached running balances are updated inside the same DB transaction as the entries;
 *  - an idempotency key can only ever produce one transaction (advisory lock + unique index).
 */
import { prisma, Prisma, type LedgerAccount, type LedgerAccountType, type LedgerMode, type LedgerTransaction } from '@okxmoney/db';
import { splitFee } from '@okxmoney/shared';
import { AppError, InsufficientFunds } from '../lib/errors';

export type Tx = Prisma.TransactionClient;
export type Direction = 'DEBIT' | 'CREDIT';
export interface EntryInput { accountId: string; amount: bigint; direction: Direction }
export interface PostInput { type: string; mode?: LedgerMode; idempotencyKey?: string; metadata?: object; entries: EntryInput[] }

export const NEGATIVE_ALLOWED: readonly LedgerAccountType[] = ['COMPANY_FLOAT', 'ONRAMP_CLEARING', 'OFFRAMP_CLEARING', 'CARD_FUNDING', 'CHAIN_DEPOSITS', 'CHAIN_WITHDRAWALS'];

/** Transaction-scoped Postgres advisory lock (released on commit/rollback). */
export async function advisoryLock(tx: Tx, key: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS ok FROM (SELECT pg_advisory_xact_lock(hashtext(${key}))) AS l`;
}

export async function getOrCreateAccount(tx: Tx, type: LedgerAccountType, opts: { userId?: string; mode?: LedgerMode } = {}): Promise<LedgerAccount> {
  const mode: LedgerMode = opts.mode ?? 'LIVE';
  const userId = opts.userId ?? null;
  if (type === 'USER' && !userId) throw new AppError(500, 'ledger_error', 'USER account needs a userId');
  const where = { type, mode, userId };
  const existing = await tx.ledgerAccount.findFirst({ where });
  if (existing) return existing;
  // (type, mode, NULL) is not covered by the unique index, so serialise creation explicitly.
  await advisoryLock(tx, `acct:${type}:${mode}:${userId ?? ''}`);
  const again = await tx.ledgerAccount.findFirst({ where });
  if (again) return again;
  return tx.ledgerAccount.create({ data: { type, mode, userId, allowNegative: NEGATIVE_ALLOWED.includes(type) } });
}

/** Pure: throws unless entries are non-empty, positive and balanced. Returns the total. */
export function validateEntries(entries: EntryInput[]): bigint {
  if (!entries.length) throw new AppError(500, 'ledger_error', 'A transaction needs entries');
  let debit = 0n;
  let credit = 0n;
  for (const e of entries) {
    if (typeof e.amount !== 'bigint' || e.amount <= 0n) throw new AppError(500, 'ledger_error', 'Entry amounts must be positive bigints');
    if (e.direction === 'DEBIT') debit += e.amount;
    else if (e.direction === 'CREDIT') credit += e.amount;
    else throw new AppError(500, 'ledger_error', 'Bad entry direction');
  }
  if (debit !== credit) throw new AppError(500, 'ledger_unbalanced', `Unbalanced transaction: debits ${debit} != credits ${credit}`);
  return debit;
}

/** Pure: net balance change per account (credit-normal). */
export function computeDeltas(entries: EntryInput[]): Map<string, bigint> {
  const m = new Map<string, bigint>();
  for (const e of entries) m.set(e.accountId, (m.get(e.accountId) ?? 0n) + (e.direction === 'CREDIT' ? e.amount : -e.amount));
  return m;
}

export interface LockedAccount { id: string; balance: bigint; allowNegative: boolean; mode: string; type: string }

/** Lock accounts FOR UPDATE in a stable order and return their current balances. */
export async function lockAccounts(tx: Tx, ids: string[]): Promise<LockedAccount[]> {
  const sorted = Array.from(new Set(ids)).sort();
  if (!sorted.length) return [];
  const rows = await tx.$queryRaw<LockedAccount[]>`SELECT id, balance, "allowNegative", mode::text AS mode, type::text AS type FROM "LedgerAccount" WHERE id IN (${Prisma.join(sorted)}) ORDER BY id FOR UPDATE`;
  return rows.map((r) => ({ ...r, balance: BigInt(r.balance) }));
}

export async function postTransaction(tx: Tx, input: PostInput): Promise<LedgerTransaction> {
  const mode: LedgerMode = input.mode ?? 'LIVE';
  validateEntries(input.entries);
  if (input.idempotencyKey) {
    await advisoryLock(tx, `ltx:${input.idempotencyKey}`);
    const existing = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: { entries: true } });
    if (existing) return existing;
  }
  const deltas = computeDeltas(input.entries);
  const locked = await lockAccounts(tx, [...deltas.keys()]);
  if (locked.length !== deltas.size) throw new AppError(500, 'ledger_error', 'Ledger account missing');
  for (const acct of locked) {
    if (acct.mode !== mode) throw new AppError(500, 'ledger_error', 'Ledger mode mismatch');
    const next = acct.balance + (deltas.get(acct.id) ?? 0n);
    if (!acct.allowNegative && next < 0n) throw new InsufficientFunds();
  }
  const created = await tx.ledgerTransaction.create({
    data: {
      type: input.type,
      mode,
      idempotencyKey: input.idempotencyKey ?? null,
      metadata: input.metadata === undefined ? undefined : (JSON.parse(JSON.stringify(input.metadata, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))) as Prisma.InputJsonValue),
      entries: { create: input.entries.map((e) => ({ accountId: e.accountId, amount: e.amount, direction: e.direction })) },
    },
    include: { entries: true },
  });
  for (const [id, delta] of deltas) {
    if (delta !== 0n) await tx.ledgerAccount.update({ where: { id }, data: { balance: { increment: delta } } });
  }
  return created;
}

export async function transfer(
  tx: Tx,
  input: { fromAccountId: string; toAccountId: string; amount: bigint; type: string; mode?: LedgerMode; idempotencyKey?: string; metadata?: object },
): Promise<LedgerTransaction> {
  if (input.fromAccountId === input.toAccountId) throw new AppError(500, 'ledger_error', 'Cannot transfer to the same account');
  return postTransaction(tx, {
    type: input.type,
    mode: input.mode,
    idempotencyKey: input.idempotencyKey,
    metadata: input.metadata,
    entries: [
      { accountId: input.fromAccountId, amount: input.amount, direction: 'DEBIT' },
      { accountId: input.toAccountId, amount: input.amount, direction: 'CREDIT' },
    ],
  });
}

/** Take a fee from an account and split it per FEE_SPLIT_BPS: 10% BURN_RESERVE, 90% OPS (treasury); remainder to OPS. */
export async function collectFee(
  tx: Tx,
  input: { fromAccountId: string; fee: bigint; source: string; mode?: LedgerMode; idempotencyKey?: string; metadata?: object },
): Promise<LedgerTransaction | null> {
  if (input.fee <= 0n) return null;
  const mode: LedgerMode = input.mode ?? 'LIVE';
  const split = splitFee(input.fee);
  const burn = await getOrCreateAccount(tx, 'BURN_RESERVE', { mode });
  const holder = await getOrCreateAccount(tx, 'HOLDER_REWARDS', { mode });
  const ops = await getOrCreateAccount(tx, 'OPS', { mode });
  const entries: EntryInput[] = [{ accountId: input.fromAccountId, amount: input.fee, direction: 'DEBIT' }];
  if (split.burn > 0n) entries.push({ accountId: burn.id, amount: split.burn, direction: 'CREDIT' });
  if (split.holderRewards > 0n) entries.push({ accountId: holder.id, amount: split.holderRewards, direction: 'CREDIT' });
  if (split.ops > 0n) entries.push({ accountId: ops.id, amount: split.ops, direction: 'CREDIT' });
  const ltx = await postTransaction(tx, {
    type: 'FEE',
    mode,
    idempotencyKey: input.idempotencyKey,
    metadata: { source: input.source, burn: split.burn.toString(), holderRewards: split.holderRewards.toString(), ops: split.ops.toString(), ...(input.metadata ?? {}) },
    entries,
  });
  const already = await tx.feeDistribution.findFirst({ where: { ledgerTxId: ltx.id } });
  if (!already) {
    await tx.feeDistribution.create({ data: { ledgerTxId: ltx.id, feeAmount: input.fee, burn: split.burn, holderRewards: split.holderRewards, ops: split.ops, source: input.source } });
  }
  return ltx;
}

export async function getUserBalance(userId: string, mode: LedgerMode = 'LIVE', db: Pick<Tx, 'ledgerAccount'> = prisma): Promise<bigint> {
  const acct = await db.ledgerAccount.findFirst({ where: { type: 'USER', mode, userId }, select: { balance: true } });
  return acct?.balance ?? 0n;
}

/** Shortcut used by money flows: the user's spendable account. */
export function userAccount(tx: Tx, userId: string, mode: LedgerMode = 'LIVE') {
  return getOrCreateAccount(tx, 'USER', { userId, mode });
}

/** Credit a user from an allow-negative source account (on-ramp, deposits, paper funding). */
export async function creditUserFrom(
  tx: Tx,
  input: { userId: string; amount: bigint; source: LedgerAccountType; type: string; mode?: LedgerMode; idempotencyKey?: string; metadata?: object },
): Promise<LedgerTransaction> {
  const mode = input.mode ?? 'LIVE';
  const from = await getOrCreateAccount(tx, input.source, { mode });
  const to = await userAccount(tx, input.userId, mode);
  return transfer(tx, { fromAccountId: from.id, toAccountId: to.id, amount: input.amount, type: input.type, mode, idempotencyKey: input.idempotencyKey, metadata: input.metadata });
}

// ---------------- Reconciliation ----------------

export interface DriftParts { debits: bigint; credits: bigint; cacheMismatch: bigint; assetShortfall: bigint; injected: bigint }
/** Pure: total absolute drift. */
export function computeDrift(p: DriftParts): bigint {
  const abs = (v: bigint) => (v < 0n ? -v : v);
  return abs(p.debits - p.credits) + abs(p.cacheMismatch) + (p.assetShortfall > 0n ? p.assetShortfall : 0n) + abs(p.injected);
}

/**
 * Compare the books with themselves and with the provider company balances.
 *  1. total debits == total credits
 *  2. each account's cached balance == balance derived from its entries
 *  3. customer liabilities (USER + ESCROW) are covered by company assets reported by providers
 *     (only enforced outside paper mode; in paper mode the mock balances are reported for info).
 * `injectDrift` lets tests and the admin "drill" prove that drift is detected.
 */
export async function reconcile(opts: { injectDrift?: bigint; mode?: LedgerMode; record?: boolean } = {}): Promise<{ ok: boolean; drift: bigint; details: object }> {
  const mode: LedgerMode = opts.mode ?? 'LIVE';
  const totals = await prisma.$queryRaw<{ direction: string; total: bigint | null }[]>`
    SELECT e.direction::text AS direction, COALESCE(SUM(e.amount), 0)::bigint AS total
    FROM "LedgerEntry" e JOIN "LedgerTransaction" t ON t.id = e."transactionId"
    WHERE t.mode = ${mode}::"LedgerMode" GROUP BY e.direction`;
  const debits = BigInt(totals.find((t) => t.direction === 'DEBIT')?.total ?? 0);
  const credits = BigInt(totals.find((t) => t.direction === 'CREDIT')?.total ?? 0);

  const mismatches = await prisma.$queryRaw<{ id: string; type: string; cached: bigint; derived: bigint }[]>`
    SELECT a.id, a.type::text AS type, a.balance AS cached,
      COALESCE(SUM(CASE WHEN e.direction = 'CREDIT' THEN e.amount ELSE -e.amount END), 0)::bigint AS derived
    FROM "LedgerAccount" a LEFT JOIN "LedgerEntry" e ON e."accountId" = a.id
    WHERE a.mode = ${mode}::"LedgerMode"
    GROUP BY a.id
    HAVING a.balance <> COALESCE(SUM(CASE WHEN e.direction = 'CREDIT' THEN e.amount ELSE -e.amount END), 0)`;
  let cacheMismatch = 0n;
  for (const m of mismatches) {
    const d = BigInt(m.cached) - BigInt(m.derived);
    cacheMismatch += d < 0n ? -d : d;
  }

  const byTypeRows = await prisma.ledgerAccount.groupBy({ by: ['type'], where: { mode }, _sum: { balance: true } });
  const byType: Record<string, string> = {};
  for (const r of byTypeRows) byType[r.type] = (r._sum.balance ?? 0n).toString();
  const liabilities = BigInt(byType.USER ?? 0) + BigInt(byType.ESCROW ?? 0);

  let companyAssets: bigint | null = null;
  const providerBalances: Record<string, string> = {};
  let paper = true;
  try {
    const [{ providers }, { env }] = await Promise.all([import('../lib/providers'), import('../env')]);
    paper = env.PAPER_MODE;
    let sum = 0n;
    for (const [network, watcher] of Object.entries(providers.chains)) {
      for (const token of ['USDC', 'USDT'] as const) {
        try {
          const b = await watcher.getCompanyBalance(token);
          providerBalances[`${network}:${token}`] = b.toString();
          sum += b;
        } catch {
          providerBalances[`${network}:${token}`] = 'unavailable';
        }
      }
    }
    // Credited deposits still waiting to be swept are ours too; withdrawals not sent yet are still owed.
    if (mode === 'LIVE' && !paper) {
      const [unswept, unsent] = await Promise.all([
        prisma.deposit.aggregate({ where: { status: 'CREDITED', sweepTxHash: null }, _sum: { amount: true } }),
        prisma.chainWithdrawal.findMany({ where: { status: { in: ['PENDING', 'BROADCAST'] } }, select: { amount: true, fee: true } }),
      ]);
      sum += unswept._sum.amount ?? 0n;
      sum -= unsent.reduce((t, w) => t + w.amount - w.fee, 0n);
    }
    // A balance we could not read is not a shortfall.
    companyAssets = Object.values(providerBalances).includes('unavailable') ? null : sum;
  } catch {
    companyAssets = null;
  }
  const assetShortfall = mode === 'LIVE' && !paper && companyAssets !== null && companyAssets < liabilities ? liabilities - companyAssets : 0n;
  const injected = opts.injectDrift ?? 0n;
  const drift = computeDrift({ debits, credits, cacheMismatch, assetShortfall, injected });
  const details = {
    mode,
    debits: debits.toString(),
    credits: credits.toString(),
    cacheMismatches: mismatches.map((m) => ({ id: m.id, type: m.type, cached: BigInt(m.cached).toString(), derived: BigInt(m.derived).toString() })),
    balancesByType: byType,
    liabilities: liabilities.toString(),
    companyAssets: companyAssets?.toString() ?? null,
    providerBalances,
    providerCheckEnforced: mode === 'LIVE' && !paper,
    assetShortfall: assetShortfall.toString(),
    injectedDrift: injected.toString(),
  };
  const ok = drift === 0n;
  if (opts.record !== false) await prisma.reconciliationRun.create({ data: { ok, drift, details: details as Prisma.InputJsonValue } });
  return { ok, drift, details };
}
