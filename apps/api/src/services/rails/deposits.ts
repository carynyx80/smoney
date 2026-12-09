/**
 * Crypto deposits: per-user addresses, watcher polling, confirmation wait, crediting (USDT auto-swapped
 * to USDC), sweeps into the company wallet, and recovery tickets.
 * Worker entry points: pollDeposits, creditConfirmedDeposits, sweepDeposits, simulateDeposit.
 */
import { randomBytes } from 'node:crypto';
import { prisma } from '@smoney/db';
import { formatUsd, getChain, txUrl, usdtToUsdc, type ChainConfig, type NetworkId, type TokenId } from '@smoney/shared';
import { providers } from '../../lib/providers';
import { redis } from '../../lib/redis';
import { AppError } from '../../lib/errors';
import { emitWebhookEvent, notify } from '../../lib/events';
import { audit } from '../../lib/audit';
import { getOrCreateAccount, transfer } from '../ledger';
import { pushBalance, sideEffects, usd } from './common';
import { watcher } from './providerAccess';

type Log = { warn: (o: object, m: string) => void; info?: (o: object, m: string) => void };

/** Networks deposits are offered on right now (paper: all; mainnet: configured EVM networks). Home chain first. */
export function activeChains(): ChainConfig[] {
  return providers.features.networks.map((n) => getChain(n)!).filter(Boolean);
}
/** Tokens accepted on a network right now. */
export function activeTokens(chain: ChainConfig): TokenId[] {
  return providers.features.tokens[chain.id] ?? chain.tokens;
}

/** Make sure the user has a deposit address on every supported network. */
export async function ensureDepositAddresses(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { derivationIndex: true } });
  const existing = await prisma.depositAddress.findMany({ where: { userId } });
  const have = new Map(existing.map((a) => [a.network, a]));
  for (const chain of activeChains()) {
    if (have.has(chain.id)) continue;
    const address = await providers.depositAddresses.getAddress(user.derivationIndex, chain.id);
    const row = await prisma.depositAddress.upsert({
      where: { userId_network: { userId, network: chain.id } },
      update: {},
      create: { userId, network: chain.id, address },
    });
    have.set(chain.id, row);
  }
  return have;
}

/** Deposit networks with the user's address. Elysium (home) first, as in CHAINS. */
export async function listDepositAddresses(userId: string) {
  if (!providers.features.deposits) return [];
  const map = await ensureDepositAddresses(userId);
  return activeChains().map((c) => ({
    network: c.id,
    name: c.name,
    address: map.get(c.id)!.address,
    tokens: activeTokens(c),
    isHome: Boolean(c.isHome),
    confirmations: c.confirmations,
    kind: c.kind,
    chainId: c.chainId ?? null,
    explorerAddress: c.explorerAddress.replace('{address}', map.get(c.id)!.address),
  }));
}

export async function listDeposits(userId: string) {
  const rows = await prisma.deposit.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 100 });
  return rows.map(serializeDeposit);
}

export function serializeDeposit(d: { id: string; network: string; token: string; txHash: string; amount: bigint; creditedUsdc: bigint | null; confirmations: number; status: string; sweepTxHash: string | null; createdAt: Date; userId?: string; address?: string }) {
  const chain = getChain(d.network);
  return {
    id: d.id, network: d.network, networkName: chain?.name ?? d.network, token: d.token, txHash: d.txHash,
    explorerUrl: chain ? txUrl(chain.id, d.txHash) : null,
    amount: usd(d.amount), credited: d.creditedUsdc != null ? usd(d.creditedUsdc) : null,
    confirmations: d.confirmations, requiredConfirmations: chain?.confirmations ?? null,
    status: d.status.toLowerCase(), swept: Boolean(d.sweepTxHash), sweepTxHash: d.sweepTxHash,
    createdAt: d.createdAt.toISOString(),
    ...(d.userId ? { userId: d.userId } : {}),
    ...(d.address ? { address: d.address } : {}),
  };
}

function validateNetworkToken(network: string, token: string) {
  const chain = getChain(network);
  if (!chain || !providers.features.networks.includes(chain.id)) throw new AppError(400, 'unsupported_network', 'That network is not supported.');
  if (!activeTokens(chain).includes(token as TokenId)) throw new AppError(400, 'unsupported_token', `${token} is not supported on ${chain.name}.`);
  return chain;
}

/**
 * Paper mode: inject a fake on-chain deposit into the mock watcher and run crediting straight away
 * (confirmations are reported as already reached).
 */
export async function simulateDeposit(userId: string, network: NetworkId, token: TokenId, amount: bigint, log?: Log) {
  const chain = validateNetworkToken(network, token);
  if (amount <= 0n) throw new AppError(400, 'invalid_amount', 'Amount must be greater than zero.');
  const addrs = await ensureDepositAddresses(userId);
  const address = addrs.get(network)!.address;
  let txHash = chain.kind === 'evm' ? `0x${randomBytes(32).toString('hex')}` : randomBytes(32).toString('hex');
  const w = watcher(network) as unknown as { injectDeposit?: (d: { address: string; token: TokenId; amount: bigint; txHash?: string; confirmations?: number }) => { txHash: string } } | null;
  try {
    if (w?.injectDeposit) txHash = w.injectDeposit({ address, token, amount, confirmations: chain.confirmations }).txHash;
  } catch (err) { log?.warn({ err }, 'mock watcher inject failed'); }
  const dep = await prisma.deposit.upsert({
    where: { network_txHash_address: { network, txHash, address } },
    update: {},
    create: { userId, network, token, address, txHash, amount, confirmations: chain.confirmations, status: 'CONFIRMING' },
  });
  await creditDeposit(dep.id, log);
  const fresh = await prisma.deposit.findUniqueOrThrow({ where: { id: dep.id } });
  return serializeDeposit(fresh);
}

/** Per-mode cursor: a paper cursor (an array index) must never be read as a mainnet block number. */
const cursorKey = (n: string) => `deposits:cursor:${providers.paperMode ? 'paper' : 'mainnet'}:${n}`;

/** Poll every chain watcher for deposits to user addresses; upsert Deposit rows. */
export async function pollDeposits(log?: Log): Promise<{ detected: number }> {
  let detected = 0;
  for (const chain of activeChains()) {
    const w = watcher(chain.id);
    if (!w) continue;
    try {
      const addrs = await prisma.depositAddress.findMany({ where: { network: chain.id }, select: { address: true, userId: true } });
      if (addrs.length === 0) continue;
      const byAddr = new Map(addrs.map((a) => [a.address.toLowerCase(), a.userId]));
      const cursor = (await redis.get(cursorKey(chain.id))) ?? null;
      const res = await w.poll(addrs.map((a) => a.address), cursor);
      for (const d of res.deposits) {
        const userId = byAddr.get(d.address.toLowerCase());
        if (!userId || !activeTokens(chain).includes(d.token)) continue;
        const existing = await prisma.deposit.findUnique({ where: { network_txHash_address: { network: chain.id, txHash: d.txHash, address: d.address } } });
        if (existing) {
          if ((existing.status === 'DETECTED' || existing.status === 'CONFIRMING') && d.confirmations > existing.confirmations) {
            await prisma.deposit.update({ where: { id: existing.id }, data: { confirmations: d.confirmations, status: 'CONFIRMING' } });
          }
          continue;
        }
        await prisma.deposit.create({
          data: { userId, network: chain.id, token: d.token, address: d.address, txHash: d.txHash, amount: d.amount, confirmations: d.confirmations, status: d.confirmations > 0 ? 'CONFIRMING' : 'DETECTED' },
        });
        detected++;
      }
      if (res.cursor) await redis.set(cursorKey(chain.id), res.cursor);
    } catch (err) {
      log?.warn({ err, network: chain.id }, 'deposit poll failed');
    }
  }
  return { detected };
}

/** Credit one deposit if it has enough confirmations. Exactly once (status guard + ledger idempotency key). */
export async function creditDeposit(depositId: string, log?: Log): Promise<boolean> {
  const dep = await prisma.deposit.findUnique({ where: { id: depositId } });
  if (!dep || (dep.status !== 'DETECTED' && dep.status !== 'CONFIRMING')) return false;
  const chain = getChain(dep.network);
  if (!chain) return false;
  let confirmations = dep.confirmations;
  if (confirmations < chain.confirmations) {
    try { confirmations = Math.max(confirmations, await watcher(dep.network)!.getConfirmations(dep.txHash)); } catch { /* keep old */ }
    if (confirmations !== dep.confirmations) await prisma.deposit.update({ where: { id: dep.id }, data: { confirmations, status: 'CONFIRMING' } });
    if (confirmations < chain.confirmations) return false;
  }

  // USDC credits 1:1; USDT is swapped to USDC (mock: 1:1 minus 0.1%).
  let credit = dep.amount;
  let swapTxHash: string | null = null;
  if (dep.token === 'USDT') {
    try {
      const r = await providers.swap.swapUsdtToUsdc(dep.amount, dep.network as NetworkId);
      credit = r.usdcOut;
      swapTxHash = r.txHash;
    } catch (err) {
      log?.warn({ err, depositId }, 'USDT swap failed; will retry');
      return false;
    }
    if (credit <= 0n || credit > dep.amount) credit = usdtToUsdc(dep.amount);
  }

  const credited = await prisma.$transaction(async (tx) => {
    const claim = await tx.deposit.updateMany({ where: { id: dep.id, status: { in: ['DETECTED', 'CONFIRMING'] } }, data: { status: 'CREDITED', confirmations, creditedUsdc: credit } });
    if (claim.count === 0) return false;
    const src = await getOrCreateAccount(tx, 'CHAIN_DEPOSITS');
    const user = await getOrCreateAccount(tx, 'USER', { userId: dep.userId });
    const ltx = await transfer(tx, {
      fromAccountId: src.id, toAccountId: user.id, amount: credit, type: 'DEPOSIT',
      idempotencyKey: `deposit:${dep.id}`,
      metadata: { network: dep.network, token: dep.token, txHash: dep.txHash, originalAmount: dep.amount.toString(), depositId: dep.id, ...(swapTxHash ? { swapTxHash } : {}) },
    });
    await tx.deposit.update({ where: { id: dep.id }, data: { ledgerTxId: ltx.id } });
    return true;
  });
  if (!credited) return false;
  await sideEffects(log,
    () => notify(dep.userId, 'deposit.credited', `${formatUsd(credit)} added`, `Your deposit on ${chain.name} arrived.`, { depositId: dep.id, amount: usd(credit) }),
    () => emitWebhookEvent(dep.userId, 'deposit.credited', { id: dep.id, source: 'crypto', network: dep.network, token: dep.token, txHash: dep.txHash, originalAmount: usd(dep.amount, 6), amount: usd(credit), currency: 'USDC' }, 'LIVE'),
    () => audit({ action: 'deposit.credited', target: dep.id, after: { userId: dep.userId, network: dep.network, token: dep.token, credited: usd(credit) } }),
    () => pushBalance(dep.userId),
  );
  return true;
}

export async function creditConfirmedDeposits(log?: Log): Promise<{ credited: number }> {
  const pending = await prisma.deposit.findMany({ where: { status: { in: ['DETECTED', 'CONFIRMING'] } }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true } });
  let credited = 0;
  for (const d of pending) {
    try { if (await creditDeposit(d.id, log)) credited++; } catch (err) { log?.warn({ err, depositId: d.id }, 'credit deposit failed'); }
  }
  return { credited };
}

/** Move credited deposits from user addresses into the company wallet (gas topped up first). */
export async function sweepDeposits(log?: Log): Promise<{ swept: number }> {
  const rows = await prisma.deposit.findMany({
    where: { status: 'CREDITED', sweepTxHash: null }, orderBy: { createdAt: 'asc' }, take: 50,
    include: { user: { select: { derivationIndex: true } } },
  });
  let swept = 0;
  for (const d of rows) {
    const w = watcher(d.network);
    if (!w) continue;
    try {
      await providers.gas.topUp(d.network as NetworkId, d.address, d.token as TokenId, d.amount);
      const { txHash } = await w.sweep(d.address, d.token as TokenId, d.amount, { derivationIndex: d.user.derivationIndex });
      const r = await prisma.deposit.updateMany({ where: { id: d.id, status: 'CREDITED', sweepTxHash: null }, data: { status: 'SWEPT', sweepTxHash: txHash } });
      if (r.count) swept++;
    } catch (err) {
      log?.warn({ err, depositId: d.id }, 'sweep failed; will retry');
    }
  }
  return { swept };
}

// ---------------------------------------------------------------- recovery tickets

export async function createRecovery(userId: string, input: { network: string; txHash: string; token: string; amount?: string; notes?: string }) {
  const r = await prisma.depositRecovery.create({
    data: { userId, network: input.network, txHash: input.txHash.trim(), token: input.token.trim().toUpperCase(), amount: input.amount ?? null, notes: input.notes ?? null },
  });
  await audit({ actorId: userId, action: 'deposit.recovery.created', target: r.id, after: { network: r.network, txHash: r.txHash, token: r.token } }).catch(() => undefined);
  return serializeRecovery(r);
}

export async function listRecoveries(userId: string) {
  const rows = await prisma.depositRecovery.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  return rows.map(serializeRecovery);
}

export function serializeRecovery(r: { id: string; network: string; txHash: string; token: string; amount: string | null; status: string; fee: bigint | null; notes: string | null; createdAt: Date; updatedAt: Date; userId?: string }) {
  return {
    id: r.id, network: r.network, txHash: r.txHash, token: r.token, amount: r.amount, status: r.status.toLowerCase(),
    fee: r.fee != null ? usd(r.fee) : null, notes: r.notes, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
    ...(r.userId ? { userId: r.userId } : {}),
  };
}
