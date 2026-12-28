/**
 * Withdrawals: send USDC/USDT from an Okxmoney balance to an outside wallet on a supported EVM network or Solana.
 *
 * Flow: request -> balance debited into CHAIN_WITHDRAWALS (fee split out) -> worker signs the transfer
 * from the hot wallet, stores the signed tx + hash (BROADCAST), broadcasts, waits for the receipt -> SENT.
 * A failure before anything was signed refunds automatically. A signed tx is only ever rebroadcast,
 * never re-signed, so a crash can't pay twice. (Solana: a signed tx whose blockhash expired without landing
 * can never land, so only then is it re-signed.)
 * Worker entry point: processWithdrawals.
 */
import { prisma } from '@okxmoney/db';
import { directAddress } from './deposits';
import { CHAINS, formatUsd, getChain, toMicro, txUrl, type NetworkId, type TokenId } from '@okxmoney/shared';
import {
  broadcastRaw, erc20Balance, formatUnits, hotWallet, isEvmAddress, isSolanaAddress, publicClient, signErc20Transfer, solanaBroadcast, solanaDestinationProblem, solanaHotWallet,
  solanaLamports, solanaSignTransfer, solanaTokenBalance, solanaTxStatus, SOLANA_TOKEN_DECIMALS, sweepDestination, tokenContract, toRawUnits, txStatus, withSenderLock,
} from '@okxmoney/providers';
import { randomBytes } from 'node:crypto';
import { providerEnv as env, providers } from '../../lib/providers';
import { AppError } from '../../lib/errors';
import { notify } from '../../lib/events';
import { audit } from '../../lib/audit';
import { collectFee, getOrCreateAccount, transfer } from '../ledger';
import { kycSatisfies } from './logic';
import { pushBalance, sideEffects, usd } from './common';
import { activeTokens } from './deposits';

type Log = { warn: (o: object, m: string) => void; info?: (o: object, m: string) => void; error?: (o: object, m: string) => void };
type Hex = `0x${string}`;

const envUsd = (key: string, dflt: string) => toMicro(String((process.env[key] ?? '').trim() || dflt));
export const WITHDRAW_MIN = () => envUsd('WITHDRAW_MIN_USD', '2');
export const WITHDRAW_FEE = () => envUsd('WITHDRAW_FEE_USD', '0.5');
export const WITHDRAW_DAILY_LIMIT = () => envUsd('WITHDRAW_DAILY_LIMIT_USD', '5000');
/** Withdrawals above this need FULL identity verification. */
export const WITHDRAW_FULL_KYC_ABOVE = () => envUsd('WITHDRAW_KYC_FULL_ABOVE_USD', '1000');
const MAX_ATTEMPTS = 5;

export function serializeWithdrawal(w: { id: string; network: string; token: string; toAddress: string; amount: bigint; fee: bigint; status: string; txHash: string | null; failureReason: string | null; createdAt: Date }) {
  const chain = getChain(w.network);
  const sent = w.amount - w.fee;
  return {
    id: w.id, network: w.network, networkName: chain?.name ?? w.network, token: w.token, toAddress: w.toAddress,
    amount: usd(sent), fee: usd(w.fee), total: usd(w.amount), status: w.status.toLowerCase(),
    txHash: w.txHash && w.status !== 'PENDING' ? w.txHash : null,
    explorerUrl: chain && w.txHash && w.status !== 'PENDING' ? txUrl(chain.id, w.txHash) : null,
    failureReason: w.failureReason, createdAt: w.createdAt.toISOString(),
  };
}

export function withdrawalConfig() {
  const f = providers.features;
  return {
    available: f.withdrawals,
    networks: f.withdrawals ? f.withdrawNetworks.map((n) => ({ network: n, name: getChain(n)?.name ?? n, tokens: activeTokens(getChain(n)!) })) : [],
    fee: usd(WITHDRAW_FEE()), min: usd(WITHDRAW_MIN()), dailyLimit: usd(WITHDRAW_DAILY_LIMIT()), fullKycAbove: usd(WITHDRAW_FULL_KYC_ABOVE()),
  };
}

export async function listWithdrawals(userId: string) {
  const rows = await prisma.chainWithdrawal.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 100 });
  return rows.map(serializeWithdrawal);
}

/** `amount` is what arrives in the outside wallet; the balance is debited amount + fee. */
export async function createWithdrawal(userId: string, input: { network: string; token: string; address: string; amount: bigint }, log?: Log) {
  if (!providers.features.withdrawals) throw new AppError(503, 'feature_unavailable', 'Withdrawals to a wallet are not available yet.');
  const chain = getChain(input.network);
  if (!chain || !providers.features.withdrawNetworks.includes(chain.id)) throw new AppError(400, 'unsupported_network', 'Withdrawals are not available on that network.');
  const token = input.token.toUpperCase() as TokenId;
  if (!activeTokens(chain).includes(token)) throw new AppError(400, 'unsupported_token', `${token} is not supported on ${chain.name}.`);
  const to = input.address.trim();
  if (chain.kind === 'solana') {
    if (!isSolanaAddress(to) || to === '11111111111111111111111111111111') throw new AppError(400, 'invalid_address', 'That is not a valid Solana wallet address.');
    if (!providers.paperMode) {
      const problem = await solanaDestinationProblem(env, to);
      if (problem) throw new AppError(400, 'invalid_address', problem);
    }
  } else if (!isEvmAddress(to) || /^0x0{40}$/i.test(to)) throw new AppError(400, 'invalid_address', 'That wallet address is not valid.');
  if (input.amount < WITHDRAW_MIN()) throw new AppError(400, 'amount_too_small', `The minimum is ${formatUsd(WITHDRAW_MIN())}.`);

  const own = await prisma.depositAddress.findFirst({ where: { address: { equals: to, mode: 'insensitive' } }, select: { id: true } });
  if (own) throw new AppError(400, 'internal_address', 'That is an Okxmoney deposit address. Send to the person by their @ instead.');
  if (CHAINS.some((c) => directAddress(c.id)?.toLowerCase() === to.toLowerCase())) throw new AppError(400, 'internal_address', 'That is the Okxmoney deposit address. Send to your own wallet instead.');

  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { status: true, kycLevel: true } });
  if (user.status === 'FROZEN' || user.status === 'DELETED') throw new AppError(403, 'account_frozen', 'Your account is frozen. Contact support.');
  if (input.amount > WITHDRAW_FULL_KYC_ABOVE() && !kycSatisfies(user.kycLevel, 'FULL')) {
    throw new AppError(403, 'kyc_required', `Verify your identity to withdraw more than ${formatUsd(WITHDRAW_FULL_KYC_ABOVE())}.`);
  }
  const since = new Date(Date.now() - 24 * 3600_000);
  const recent = await prisma.chainWithdrawal.aggregate({ where: { userId, createdAt: { gte: since }, status: { not: 'FAILED' } }, _sum: { amount: true } });
  if ((recent._sum.amount ?? 0n) + input.amount > WITHDRAW_DAILY_LIMIT()) {
    throw new AppError(403, 'limit_reached', `You can withdraw up to ${formatUsd(WITHDRAW_DAILY_LIMIT())} per 24 hours.`);
  }

  const fee = WITHDRAW_FEE();
  const total = input.amount + fee;
  const w = await prisma.$transaction(async (tx) => {
    const row = await tx.chainWithdrawal.create({ data: { userId, network: chain.id, token, toAddress: to, amount: total, fee } });
    const userAcct = await getOrCreateAccount(tx, 'USER', { userId });
    const clearing = await getOrCreateAccount(tx, 'CHAIN_WITHDRAWALS');
    const ltx = await transfer(tx, {
      fromAccountId: userAcct.id, toAccountId: clearing.id, amount: total, type: 'WITHDRAWAL',
      idempotencyKey: `withdrawal:${row.id}`, metadata: { withdrawalId: row.id, network: chain.id, token, to, fee: fee.toString() },
    });
    if (fee > 0n) await collectFee(tx, { fromAccountId: clearing.id, fee, source: 'WITHDRAWAL', idempotencyKey: `withdrawal-fee:${row.id}` });
    return tx.chainWithdrawal.update({ where: { id: row.id }, data: { ledgerTxId: ltx.id } });
  });
  await sideEffects(log,
    () => audit({ actorId: userId, action: 'withdrawal.created', target: w.id, after: { network: w.network, token: w.token, to: w.toAddress, amount: usd(input.amount) } }),
    () => pushBalance(userId),
  );
  // Kick it off straight away; the worker retries if this attempt fails.
  await processOne(w.id, log).catch((err) => log?.warn({ err, withdrawalId: w.id }, 'withdrawal first attempt failed'));
  return serializeWithdrawal(await prisma.chainWithdrawal.findUniqueOrThrow({ where: { id: w.id } }));
}

/** Mark failed and refund the full debit (fee included) exactly once. Only for withdrawals that were never signed. */
export async function failWithdrawal(id: string, reason: string, log?: Log): Promise<boolean> {
  const done = await prisma.$transaction(async (tx) => {
    const claim = await tx.chainWithdrawal.updateMany({ where: { id, status: { in: ['PENDING', 'BROADCAST'] } }, data: { status: 'FAILED', failureReason: reason.slice(0, 300) } });
    if (claim.count === 0) return null;
    const w = await tx.chainWithdrawal.findUniqueOrThrow({ where: { id } });
    const clearing = await getOrCreateAccount(tx, 'CHAIN_WITHDRAWALS');
    const userAcct = await getOrCreateAccount(tx, 'USER', { userId: w.userId });
    await transfer(tx, {
      fromAccountId: clearing.id, toAccountId: userAcct.id, amount: w.amount, type: 'WITHDRAWAL_REFUND',
      idempotencyKey: `withdrawal-refund:${w.id}`, metadata: { withdrawalId: w.id, reason },
    });
    return w;
  });
  if (!done) return false;
  await sideEffects(log,
    () => notify(done.userId, 'cashout.updated', 'Withdrawal refunded', `Your ${formatUsd(done.amount - done.fee)} withdrawal could not be sent. The full amount is back in your balance.`, { withdrawalId: done.id }),
    () => audit({ action: 'withdrawal.failed', target: done.id, after: { reason } }),
    () => pushBalance(done.userId),
  );
  return true;
}

async function markSent(id: string, log?: Log) {
  const r = await prisma.chainWithdrawal.updateMany({ where: { id, status: { in: ['PENDING', 'BROADCAST'] } }, data: { status: 'SENT' } });
  if (!r.count) return;
  const w = await prisma.chainWithdrawal.findUniqueOrThrow({ where: { id } });
  const chain = getChain(w.network);
  await sideEffects(log,
    () => notify(w.userId, 'cashout.updated', `${formatUsd(w.amount - w.fee)} sent`, `Your ${w.token} is on its way to ${w.toAddress.slice(0, 6)}…${w.toAddress.slice(-4)} on ${chain?.name ?? w.network}.`, { withdrawalId: w.id, txHash: w.txHash }),
    () => audit({ action: 'withdrawal.sent', target: w.id, after: { txHash: w.txHash } }),
  );
}

/** Advance one withdrawal as far as it can go right now. */
export async function processOne(id: string, log?: Log): Promise<void> {
  const w = await prisma.chainWithdrawal.findUnique({ where: { id } });
  if (!w || (w.status !== 'PENDING' && w.status !== 'BROADCAST')) return;
  const network = w.network as NetworkId;

  if (providers.paperMode) {
    const hash = `0x${randomBytes(32).toString('hex')}`;
    await prisma.chainWithdrawal.update({ where: { id }, data: { status: 'BROADCAST', txHash: hash } });
    await markSent(id, log);
    return;
  }

  if (getChain(network)?.kind === 'solana') { await processSolana(w, log); return; }

  // Already signed: only ever rebroadcast that exact tx and follow its receipt.
  if (w.signedTx && w.txHash) {
    const status = await txStatus(env, network, w.txHash as Hex);
    if (status === 'success') { await markSent(id, log); return; }
    if (status === 'reverted') {
      // The transfer reverted on-chain, so no tokens left the hot wallet: refund.
      await failWithdrawal(id, 'The transfer reverted on-chain', log);
      return;
    }
    await broadcastRaw(env, network, w.signedTx as Hex);
    return;
  }

  const c = tokenContract(env, network, w.token as TokenId);
  if (!c) { await failWithdrawal(id, `${w.token} is not configured on ${network}`, log); return; }
  const hot = hotWallet(env);
  const raw = toRawUnits(w.amount - w.fee, c.decimals);

  await withSenderLock(`${network}:${hot.address}`, async () => {
    const bal = await erc20Balance(env, network, c, hot.address);
    if (bal < raw) {
      log?.error?.({ withdrawalId: id, network, token: w.token, need: raw.toString(), have: bal.toString() }, 'HOT WALLET LOW: withdrawal waiting for funds');
      await prisma.chainWithdrawal.update({ where: { id }, data: { attempts: { increment: 1 } } });
      return;
    }
    let signed: { hash: Hex; serialized: Hex };
    try {
      signed = await signErc20Transfer(env, network, hot, c, w.toAddress, raw);
    } catch (err) {
      const after = await prisma.chainWithdrawal.update({ where: { id }, data: { attempts: { increment: 1 } } });
      log?.warn({ err, withdrawalId: id }, 'withdrawal sign failed');
      if (after.attempts >= MAX_ATTEMPTS) await failWithdrawal(id, err instanceof Error ? err.message : 'Signing failed', log);
      return;
    }
    // Persist before broadcasting. From here on the tx is only rebroadcast.
    const saved = await prisma.chainWithdrawal.updateMany({ where: { id, status: 'PENDING', signedTx: null }, data: { status: 'BROADCAST', txHash: signed.hash, signedTx: signed.serialized, attempts: { increment: 1 } } });
    if (!saved.count) return;
    await broadcastRaw(env, network, signed.serialized);
  });
}

/** Solana: sign once, rebroadcast while the blockhash is valid; re-sign only after it provably expired. */
async function processSolana(w: { id: string; token: string; toAddress: string; amount: bigint; fee: bigint; signedTx: string | null; txHash: string | null; attempts: number }, log?: Log): Promise<void> {
  const id = w.id;
  if (w.signedTx && w.txHash) {
    const status = await solanaTxStatus(env, w.txHash, w.signedTx);
    if (status === 'success') { await markSent(id, log); return; }
    if (status === 'reverted') { await failWithdrawal(id, 'The transfer failed on-chain', log); return; }
    if (status === 'pending') { await solanaBroadcast(env, w.signedTx).catch((err) => log?.warn({ err, withdrawalId: id }, 'solana rebroadcast failed')); return; }
    // expired: it never landed and never can. Re-sign, or refund after too many tries.
    if (w.attempts >= MAX_ATTEMPTS) { await failWithdrawal(id, 'The Solana network did not accept the transfer in time', log); return; }
    await prisma.chainWithdrawal.updateMany({ where: { id, status: 'BROADCAST', txHash: w.txHash }, data: { status: 'PENDING', signedTx: null, txHash: null } });
    return;
  }
  const hot = solanaHotWallet(env);
  const token = w.token as TokenId;
  const raw = toRawUnits(w.amount - w.fee, SOLANA_TOKEN_DECIMALS);
  await withSenderLock(`solana:${hot.address}`, async () => {
    const [bal, lamports] = await Promise.all([solanaTokenBalance(env, hot.address, token), solanaLamports(env, hot.address)]);
    // ~0.0021 SOL covers a new token account for the receiver plus fees.
    if (bal < raw || lamports < 2_500_000n) {
      log?.error?.({ withdrawalId: id, network: 'solana', token, need: raw.toString(), have: bal.toString(), lamports: lamports.toString() }, 'HOT WALLET LOW: withdrawal waiting for funds');
      return;
    }
    let signed: { hash: string; serialized: string };
    try {
      signed = await solanaSignTransfer(env, hot, token, w.toAddress, raw);
    } catch (err) {
      const after = await prisma.chainWithdrawal.update({ where: { id }, data: { attempts: { increment: 1 } } });
      log?.warn({ err, withdrawalId: id }, 'solana withdrawal sign failed');
      if (after.attempts >= MAX_ATTEMPTS) await failWithdrawal(id, err instanceof Error ? err.message : 'Signing failed', log);
      return;
    }
    const saved = await prisma.chainWithdrawal.updateMany({ where: { id, status: 'PENDING', signedTx: null }, data: { status: 'BROADCAST', txHash: signed.hash, signedTx: signed.serialized, attempts: { increment: 1 } } });
    if (!saved.count) return;
    await solanaBroadcast(env, signed.serialized).catch((err) => log?.warn({ err, withdrawalId: id }, 'solana broadcast failed; status check will decide'));
  });
}

/** Worker job: rebroadcast/confirm signed withdrawals first (nonce order), then sign new ones. */
export async function processWithdrawals(log?: Log): Promise<{ sent: number; pending: number }> {
  const rows = await prisma.chainWithdrawal.findMany({ where: { status: { in: ['BROADCAST', 'PENDING'] } }, orderBy: [{ status: 'desc' }, { createdAt: 'asc' }], take: 25, select: { id: true } });
  for (const r of rows) {
    try { await processOne(r.id, log); } catch (err) { log?.warn({ err, withdrawalId: r.id }, 'withdrawal step failed; will retry'); }
  }
  const [sent, pending] = await Promise.all([
    prisma.chainWithdrawal.count({ where: { status: 'SENT', updatedAt: { gte: new Date(Date.now() - 60_000) } } }),
    prisma.chainWithdrawal.count({ where: { status: { in: ['PENDING', 'BROADCAST'] } } }),
  ]);
  return { sent, pending };
}

/**
 * Admin treasury view: hot wallet address, its native (gas) and stablecoin balances per live network,
 * where sweeps land, and the withdrawal queue. Public addresses only.
 */
export async function treasury() {
  const f = providers.features;
  const queue = await prisma.chainWithdrawal.groupBy({ by: ['status'], _count: { _all: true }, _sum: { amount: true } });
  const base = {
    mode: providers.paperMode ? 'paper' : 'mainnet',
    features: f,
    queue: queue.map((q) => ({ status: q.status.toLowerCase(), count: q._count._all, total: usd(q._sum.amount ?? 0n) })),
  };
  if (providers.paperMode) return { ...base, hotWallet: null, networks: [] };
  let hot: string | null = null;
  try { hot = hotWallet(env).address; } catch { hot = null; }
  const networks = await Promise.all(f.networks.map(async (n) => {
    const chain = getChain(n)!;
    const out: { network: string; name: string; sweepTo: string | null; native: string | null; tokens: Record<string, string | null>; error?: string } = { network: n, name: chain.name, sweepTo: null, native: null, tokens: {} };
    try {
      if (chain.kind === 'solana') {
        const sol = solanaHotWallet(env).address;
        out.sweepTo = directAddress(n);
        out.native = formatUnits(await solanaLamports(env, sol), 9);
        for (const t of activeTokens(chain)) out.tokens[t] = formatUnits(await solanaTokenBalance(env, sol, t), SOLANA_TOKEN_DECIMALS);
        return out;
      }
      out.sweepTo = sweepDestination(env, n);
      if (hot) {
        const pc = await publicClient(env, n);
        out.native = formatUnits(await pc.getBalance({ address: hot as Hex }), 18);
        for (const t of activeTokens(chain)) {
          const c = tokenContract(env, n, t);
          out.tokens[t] = c ? formatUnits(await erc20Balance(env, n, c, hot), c.decimals) : null;
        }
      }
    } catch (err) {
      out.error = err instanceof Error ? err.message.slice(0, 200) : 'unavailable';
    }
    return out;
  }));
  return { ...base, hotWallet: hot, networks };
}
