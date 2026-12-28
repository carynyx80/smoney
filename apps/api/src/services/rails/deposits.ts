/**
 * Crypto deposits: per-user addresses, watcher polling, confirmation wait, crediting (USDT auto-swapped
 * to USDC), sweeps into the company wallet, and recovery tickets.
 * Worker entry points: pollDeposits, creditConfirmedDeposits, sweepDeposits, simulateDeposit.
 */
import { randomBytes } from 'node:crypto';
import { prisma, type DepositStatus } from '@okxmoney/db';
import { formatUsd, getChain, NETWORK_IDS, networkName, recordedNetwork, txUrl, usdtToUsdc, type ChainConfig, type NetworkId, type TokenId } from '@okxmoney/shared';
import { providerEnv, providers } from '../../lib/providers';
import { redis } from '../../lib/redis';
import { AppError } from '../../lib/errors';
import { emitWebhookEvent, notify } from '../../lib/events';
import { audit } from '../../lib/audit';
import { getOrCreateAccount, transfer } from '../ledger';
import { pushBalance, sideEffects, usd } from './common';
import { watcher } from './providerAccess';
import { companyWallet } from '@okxmoney/providers';

const isDirect = () => !providers.paperMode && providers.features.depositMode === 'direct';
/** Addresses compare case-insensitively (stored lowercase). */
const normAddress = (a: string) => a.toLowerCase();
/** Where direct deposits go on a network (the company wallet), or null. */
export function directAddress(network: string): string | null {
  return companyWallet(providerEnv as Record<string, string | undefined>, network as NetworkId);
}

type Log = { warn: (o: object, m: string) => void; info?: (o: object, m: string) => void };

/** Networks deposits are offered on right now (X Layer; on mainnet only once it is configured). */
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

/** Deposit networks (X Layer) with the user's address. */
export async function listDepositAddresses(userId: string) {
  if (!providers.features.deposits) return [];
  if (isDirect()) {
    return activeChains().flatMap((c) => {
      const address = directAddress(c.id);
      if (!address) return [];
      return [{
        network: c.id, name: c.name, address, tokens: activeTokens(c), isHome: Boolean(c.isHome), confirmations: c.confirmations,
        kind: c.kind, chainId: c.chainId ?? null, explorerAddress: c.explorerAddress.replace('{address}', address),
        direct: true,
      }];
    });
  }
  if (providers.paperMode) {
    // Test-money addresses belong to nobody: real crypto sent to one is lost for good, so never show it.
    return activeChains().map((c) => ({
      network: c.id, name: c.name, address: null, tokens: activeTokens(c), isHome: Boolean(c.isHome), confirmations: c.confirmations,
      kind: c.kind, chainId: c.chainId ?? null, explorerAddress: null, testMoney: true,
    }));
  }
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
  return {
    id: d.id, network: d.network, networkName: networkName(d.network), token: d.token, txHash: d.txHash,
    explorerUrl: txUrl(d.network, d.txHash),
    amount: usd(d.amount), credited: d.creditedUsdc != null ? usd(d.creditedUsdc) : null,
    confirmations: d.confirmations, requiredConfirmations: recordedNetwork(d.network)?.confirmations ?? null,
    status: d.status.toLowerCase(), swept: Boolean(d.sweepTxHash), sweepTxHash: d.sweepTxHash,
    createdAt: d.createdAt.toISOString(),
    ...(d.userId ? { userId: d.userId } : {}),
    ...(d.address ? { address: d.address } : {}),
  };
}

function validateNetworkToken(network: string, token: string) {
  const chain = getChain(network);
  if (!chain || !providers.features.networks.includes(chain.id)) throw new AppError(400, 'unsupported_network', 'That network is not supported. Okxmoney only uses X Layer.');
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
  let txHash = `0x${randomBytes(32).toString('hex')}`;
  const w = watcher(network) as unknown as { injectDeposit?: (d: { address: string; token: TokenId; amount: bigint; txHash?: string; confirmations?: number }) => { txHash: string } } | null;
  try {
    if (w?.injectDeposit) txHash = w.injectDeposit({ address, token, amount, confirmations: chain.confirmations }).txHash;
  } catch (err) { log?.warn({ err }, 'mock watcher inject failed'); }
  const dep = await prisma.deposit.upsert({
    where: { network_txHash_address_logIndex: { network, txHash, address, logIndex: 0 } },
    update: {},
    create: { userId, network, token, address, txHash, logIndex: 0, amount, confirmations: chain.confirmations, status: 'CONFIRMING' },
  });
  await creditDeposit(dep.id, log);
  const fresh = await prisma.deposit.findUniqueOrThrow({ where: { id: dep.id } });
  return serializeDeposit(fresh);
}

/** Per-mode cursor: a paper cursor (an array index) must never be read as a mainnet block number. */
const cursorKey = (n: string) => `deposits:cursor:${providers.paperMode ? 'paper' : 'mainnet'}:${n}`;

/** Poll every chain watcher for deposits to user addresses; upsert Deposit rows. */
export async function pollDeposits(log?: Log): Promise<{ detected: number }> {
  if (isDirect()) return pollDirectDeposits(log);
  let detected = 0;
  for (const chain of activeChains()) {
    const w = watcher(chain.id);
    if (!w) continue;
    try {
      const addrs = await prisma.depositAddress.findMany({ where: { network: chain.id }, select: { address: true, userId: true } });
      // With no addresses yet this still moves the cursor along, so the first deposit is found quickly.
      const byAddr = new Map(addrs.map((a) => [a.address.toLowerCase(), a.userId]));
      const cursor = (await redis.get(cursorKey(chain.id))) ?? null;
      const res = await w.poll(addrs.map((a) => a.address), cursor);
      for (const d of res.deposits) {
        const userId = byAddr.get(d.address.toLowerCase());
        if (!userId || !activeTokens(chain).includes(d.token)) continue;
        const existing = await prisma.deposit.findUnique({ where: { network_txHash_address_logIndex: { network: chain.id, txHash: d.txHash, address: d.address, logIndex: d.logIndex ?? -1 } } });
        if (existing) {
          if ((existing.status === 'DETECTED' || existing.status === 'CONFIRMING') && d.confirmations > existing.confirmations) {
            await prisma.deposit.update({ where: { id: existing.id }, data: { confirmations: d.confirmations, status: 'CONFIRMING' } });
          }
          continue;
        }
        await prisma.deposit.create({
          data: { userId, network: chain.id, token: d.token, address: d.address, txHash: d.txHash, logIndex: d.logIndex ?? -1, fromAddress: d.from?.toLowerCase() ?? null, amount: d.amount, confirmations: d.confirmations, status: d.confirmations > 0 ? 'CONFIRMING' : 'DETECTED' },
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
  // A deposit recorded on a retired network has no watcher any more: it is credited only if we already saw enough confirmations.
  const chain = recordedNetwork(dep.network);
  if (!chain) return false;
  let confirmations = dep.confirmations;
  if (confirmations < chain.confirmations) {
    const w = watcher(dep.network);
    if (!w) return false;
    try { confirmations = Math.max(confirmations, await w.getConfirmations(dep.txHash)); } catch { /* keep old */ }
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
  const open = { status: { in: ['DETECTED', 'CONFIRMING'] as DepositStatus[] } };
  // Retired networks are read separately, so rows that can no longer confirm never crowd out X Layer deposits.
  const [current, retired] = await Promise.all([
    prisma.deposit.findMany({ where: { ...open, network: { in: NETWORK_IDS } }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true } }),
    prisma.deposit.findMany({ where: { ...open, network: { notIn: NETWORK_IDS } }, orderBy: { confirmations: 'desc' }, take: 50, select: { id: true } }),
  ]);
  let credited = 0;
  for (const d of [...current, ...retired]) {
    try { if (await creditDeposit(d.id, log)) credited++; } catch (err) { log?.warn({ err, depositId: d.id }, 'credit deposit failed'); }
  }
  return { credited };
}

/** Move credited deposits from user addresses into the company wallet (gas topped up first). */
export async function sweepDeposits(log?: Log): Promise<{ swept: number }> {
  if (isDirect()) {
    // Direct deposits already sit in the company wallet: nothing to move.
    const r = await prisma.deposit.updateMany({ where: { status: 'CREDITED', sweepTxHash: null }, data: { status: 'SWEPT', sweepTxHash: 'direct' } });
    return { swept: r.count };
  }
  const rows = await prisma.deposit.findMany({
    where: { status: 'CREDITED', sweepTxHash: null, network: { in: NETWORK_IDS } }, orderBy: { createdAt: 'asc' }, take: 50,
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

// ---------------------------------------------------------------- direct deposits (company wallet)

type Observed = { token: TokenId; address: string; txHash: string; amount: bigint; confirmations: number; from?: string; logIndex?: number };

/** Record one transfer to the company wallet for `userId`. Returns the row, or null if it belongs to someone else. */
async function recordDirect(userId: string, network: string, d: Observed) {
  const key = { network, txHash: d.txHash, address: d.address, logIndex: d.logIndex ?? -1 };
  const existing = await prisma.deposit.findUnique({ where: { network_txHash_address_logIndex: key } });
  if (existing) {
    if (existing.userId !== userId) return null;
    if ((existing.status === 'DETECTED' || existing.status === 'CONFIRMING') && d.confirmations > existing.confirmations) {
      return prisma.deposit.update({ where: { id: existing.id }, data: { confirmations: d.confirmations, status: 'CONFIRMING' } });
    }
    return existing;
  }
  try {
    return await prisma.deposit.create({
      data: { userId, ...key, token: d.token, fromAddress: d.from ? normAddress(d.from) : null, amount: d.amount, confirmations: d.confirmations, status: d.confirmations > 0 ? 'CONFIRMING' : 'DETECTED' },
    });
  } catch {
    return prisma.deposit.findUnique({ where: { network_txHash_address_logIndex: key } }).then((r) => (r && r.userId === userId ? r : null));
  }
}

/** Watch each company wallet; credit transfers whose sender is a wallet a user linked. Others wait for a claim. */
async function pollDirectDeposits(log?: Log): Promise<{ detected: number }> {
  let detected = 0;
  for (const chain of activeChains()) {
    const w = watcher(chain.id);
    const company = directAddress(chain.id);
    if (!w || !company) continue;
    try {
      const cursor = (await redis.get(cursorKey(`direct:${chain.id}`))) ?? null;
      const res = await w.poll([company], cursor);
      const senders = [...new Set(res.deposits.map((d) => (d.from ? normAddress(d.from) : null)).filter((x): x is string => Boolean(x)))];
      const owners = senders.length ? await prisma.linkedWallet.findMany({ where: { address: { in: senders } }, select: { address: true, userId: true } }) : [];
      const byWallet = new Map(owners.map((o) => [o.address, o.userId]));
      for (const d of res.deposits) {
        if (!activeTokens(chain).includes(d.token)) continue;
        const userId = d.from ? byWallet.get(normAddress(d.from)) : undefined;
        if (!userId) continue; // unknown sender: the user can claim it after linking the wallet
        const before = await prisma.deposit.count({ where: { network: chain.id, txHash: d.txHash, address: d.address, logIndex: d.logIndex ?? -1 } });
        if (await recordDirect(userId, chain.id, d) && before === 0) detected++;
      }
      if (res.cursor) await redis.set(cursorKey(`direct:${chain.id}`), res.cursor);
    } catch (err) {
      log?.warn({ err, network: chain.id }, 'direct deposit poll failed');
    }
  }
  return { detected };
}

/** Pull a 0x transaction hash out of a hash or an explorer link. */
export function parseTxHash(input: string): string | null {
  const m = input.trim().match(/0x[0-9a-fA-F]{64}/);
  return m ? m[0].toLowerCase() : null;
}

/**
 * "I sent it, here is the transaction": credit USDC sent to the company wallet in that transaction,
 * but only from wallets this user has linked (signed for). Each transfer can be credited once.
 */
export async function claimDeposit(userId: string, input: { network: string; tx: string }, log?: Log) {
  if (!isDirect()) throw new AppError(400, 'not_available', 'Your deposits are detected automatically.');
  const chain = validateNetworkToken(input.network, 'USDC');
  const txHash = parseTxHash(input.tx);
  if (!txHash) throw new AppError(400, 'invalid_tx', 'Paste the transaction hash (0x… 64 characters) or its explorer link.');
  const company = directAddress(chain.id);
  const w = watcher(chain.id);
  if (!company || !w?.transfersInTx) throw new AppError(503, 'feature_unavailable', 'Deposits are not available on this network yet.');
  const transfers = (await w.transfersInTx(txHash, company)).filter((d) => activeTokens(chain).includes(d.token));
  if (!transfers.length) throw new AppError(404, 'no_deposit_found', `No USDC sent to the Okxmoney address on ${chain.name} in that transaction. Check the network and that it succeeded.`);
  const mine = new Set((await prisma.linkedWallet.findMany({ where: { userId }, select: { address: true } })).map((x) => x.address));
  const ours = transfers.filter((d) => d.from && mine.has(normAddress(d.from)));
  if (!ours.length) throw new AppError(403, 'wallet_not_linked', 'That payment came from a wallet you have not linked. Link the wallet you sent from, then try again.');
  const rows = [];
  for (const d of ours) {
    const row = await recordDirect(userId, chain.id, d);
    if (!row) throw new AppError(409, 'already_claimed', 'That payment has already been credited.');
    rows.push(row);
  }
  for (const r of rows) await creditDeposit(r.id, log);
  const fresh = await prisma.deposit.findMany({ where: { id: { in: rows.map((r) => r.id) } } });
  return { items: fresh.map(serializeDeposit) };
}

// ---------------------------------------------------------------- recovery tickets
// `network` is free text here on purpose: a ticket is how someone reports money sent on a network we do not support.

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
