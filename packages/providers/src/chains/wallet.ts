/**
 * Live EVM wallet layer for X Layer.
 *
 * Keys come from ONE secret, HD_MASTER_SEED: a BIP-39 mnemonic (12-24 words) or a 0x hex seed.
 *   deposit address of user N : m/44'/60'/0'/0/N
 *   hot wallet (gas + payouts) : m/44'/60'/1'/0/0   (override with HOT_WALLET_PRIVATE_KEY)
 * Sweeps go to COMPANY_WALLET_<NETWORK> when set, otherwise to the hot wallet.
 *
 * Private keys only ever live in this process's memory. They are never logged, returned from an API
 * or written to the database; only public addresses leave this module.
 */
import {
  createPublicClient, createWalletClient, defineChain, encodeFunctionData, erc20Abi, getAddress, hexToBytes, http, isAddress, keccak256, parseTransaction,
  TransactionReceiptNotFoundError, type Address, type Chain, type Hex, type PublicClient,
} from 'viem';
import { HDKey, hdKeyToAccount, mnemonicToAccount, privateKeyToAccount, type HDAccount, type PrivateKeyAccount } from 'viem/accounts';
import { getChain, type NetworkId, type TokenId } from '@okxmoney/shared';
import { envStr, requireEnv, scaleDecimals, ProviderNotConfiguredError, type EnvBag } from '../util';

export type LocalAccount = HDAccount | PrivateKeyAccount;
type EvmPath = `m/44'/60'/${string}`;

export const DEPOSIT_PATH = (index: number): EvmPath => `m/44'/60'/0'/0/${index}`;
export const HOT_WALLET_PATH: EvmPath = `m/44'/60'/1'/0/0`;

const NATIVE: Record<NetworkId, { name: string; symbol: string }> = {
  xlayer: { name: 'OKB', symbol: 'OKB' },
};

/** Is HD_MASTER_SEED (or HOT_WALLET_PRIVATE_KEY for the hot wallet) present? */
export function hasMasterSeed(env: EnvBag): boolean {
  return Boolean(envStr(env, 'HD_MASTER_SEED'));
}

/** True when the string looks like a BIP-39 phrase (12/15/18/21/24 lowercase words). */
export function looksLikeMnemonic(s: string): boolean {
  const words = s.trim().split(/\s+/);
  return [12, 15, 18, 21, 24].includes(words.length) && words.every((w) => /^[a-z]+$/.test(w));
}

const accountCache = new WeakMap<EnvBag, Map<string, LocalAccount>>();

/** Derive the account at an EVM path from HD_MASTER_SEED. Throws ProviderNotConfiguredError if unset. */
export function deriveAccount(env: EnvBag, path: EvmPath): LocalAccount {
  let cache = accountCache.get(env);
  if (!cache) { cache = new Map(); accountCache.set(env, cache); }
  const hit = cache.get(path);
  if (hit) return hit;
  const seed = requireEnv(env, 'HD wallet', ['HD_MASTER_SEED']).HD_MASTER_SEED;
  let account: LocalAccount;
  if (looksLikeMnemonic(seed)) {
    account = mnemonicToAccount(seed.trim(), { path });
  } else if (/^(0x)?[0-9a-fA-F]{32,128}$/.test(seed)) {
    const hex = (seed.startsWith('0x') ? seed : `0x${seed}`) as Hex;
    account = hdKeyToAccount(HDKey.fromMasterSeed(hexToBytes(hex)), { path });
  } else {
    throw new Error('HD_MASTER_SEED must be a 12-24 word BIP-39 phrase or a hex seed.');
  }
  cache.set(path, account);
  return account;
}

export function depositAccount(env: EnvBag, index: number): LocalAccount {
  if (!Number.isInteger(index) || index < 0) throw new Error('derivation index must be a non-negative integer');
  return deriveAccount(env, DEPOSIT_PATH(index));
}

/** Hot wallet: pays gas top-ups and crypto withdrawals. */
export function hotWallet(env: EnvBag): LocalAccount {
  const pk = envStr(env, 'HOT_WALLET_PRIVATE_KEY');
  if (pk) return privateKeyToAccount((pk.startsWith('0x') ? pk : `0x${pk}`) as Hex);
  if (!hasMasterSeed(env)) throw new ProviderNotConfiguredError('Hot wallet', ['HD_MASTER_SEED or HOT_WALLET_PRIVATE_KEY']);
  return deriveAccount(env, HOT_WALLET_PATH);
}

/** Where sweeps land: COMPANY_WALLET_<NETWORK> if set, else the hot wallet. */
export function sweepDestination(env: EnvBag, network: NetworkId): Address {
  const cold = envStr(env, `COMPANY_WALLET_${network.toUpperCase()}`);
  if (cold) {
    if (!isAddress(cold, { strict: false })) throw new Error(`COMPANY_WALLET_${network.toUpperCase()} is not a valid address`);
    return getAddress(cold.toLowerCase());
  }
  return hotWallet(env).address;
}

// ------------------------------------------------------------------ clients

const chainCache = new Map<string, Promise<Chain>>();

/** viem Chain for a network. The chain id is read from the RPC (eth_chainId) unless CHAIN_ID_<NETWORK> is set. */
export function evmChain(env: EnvBag, network: NetworkId): Promise<Chain> {
  const cfg = getChain(network);
  if (!cfg) throw new Error(`Unknown network ${network}`);
  const url = requireEnv(env, `${cfg.name} RPC`, [cfg.rpcEnv])[cfg.rpcEnv];
  const key = `${network}|${url}`;
  let p = chainCache.get(key);
  if (!p) {
    p = (async () => {
      const forced = envStr(env, `CHAIN_ID_${network.toUpperCase()}`);
      let id = forced ? Number(forced) : NaN;
      if (!Number.isInteger(id)) {
        const probe = createPublicClient({ transport: http(url, { timeout: 15_000 }) });
        id = await probe.getChainId();
      }
      const native = NATIVE[network];
      return defineChain({ id, name: cfg.name, nativeCurrency: { ...native, decimals: 18 }, rpcUrls: { default: { http: [url] } } });
    })();
    p.catch(() => chainCache.delete(key));
    chainCache.set(key, p);
  }
  return p;
}

export async function publicClient(env: EnvBag, network: NetworkId): Promise<PublicClient> {
  const chain = await evmChain(env, network);
  return createPublicClient({ chain, transport: http(chain.rpcUrls.default.http[0], { timeout: 20_000, retryCount: 2 }) }) as PublicClient;
}

export async function walletClient(env: EnvBag, network: NetworkId, account: LocalAccount) {
  const chain = await evmChain(env, network);
  return createWalletClient({ account, chain, transport: http(chain.rpcUrls.default.http[0], { timeout: 20_000, retryCount: 2 }) });
}

/** Per-network nonce lock so two sends from the same hot wallet never race. */
const locks = new Map<string, Promise<unknown>>();
export async function withSenderLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  locks.set(key, next.catch(() => undefined));
  return next;
}

// ------------------------------------------------------------------ ERC-20 helpers

export interface TokenContractRef { address: string; decimals: number }

/** Micro-USDC (6 dp) -> raw token units. */
export function toRawUnits(micro: bigint, decimals: number): bigint {
  return scaleDecimals(micro, 6, decimals);
}

export async function erc20Balance(env: EnvBag, network: NetworkId, token: TokenContractRef, owner: string): Promise<bigint> {
  const pc = await publicClient(env, network);
  return pc.readContract({ address: getAddress(token.address), abi: erc20Abi, functionName: 'balanceOf', args: [getAddress(owner)] });
}

/**
 * Send an ERC-20 transfer and wait for it to be mined. Throws if it reverts.
 * Returns the tx hash; the caller stores it BEFORE waiting is not possible here, so callers that need
 * crash-safety pass `onBroadcast` to persist the hash as soon as it exists.
 */
export async function sendErc20(
  env: EnvBag, network: NetworkId, from: LocalAccount, token: TokenContractRef, to: string, rawAmount: bigint,
  opts: { onBroadcast?: (hash: Hex) => Promise<void>; waitMs?: number } = {},
): Promise<{ txHash: Hex }> {
  return withSenderLock(`${network}:${from.address}`, async () => {
    const wc = await walletClient(env, network, from);
    const pc = await publicClient(env, network);
    const hash = await wc.writeContract({ address: getAddress(token.address), abi: erc20Abi, functionName: 'transfer', args: [getAddress(to), rawAmount], chain: wc.chain, account: from });
    if (opts.onBroadcast) await opts.onBroadcast(hash);
    const receipt = await pc.waitForTransactionReceipt({ hash, timeout: opts.waitMs ?? 90_000 });
    if (receipt.status !== 'success') throw new Error(`${network} transfer ${hash} reverted`);
    return { txHash: hash };
  });
}

/** Send native coin (gas top-up). */
export async function sendNative(env: EnvBag, network: NetworkId, from: LocalAccount, to: string, wei: bigint): Promise<{ txHash: Hex }> {
  return withSenderLock(`${network}:${from.address}`, async () => {
    const wc = await walletClient(env, network, from);
    const pc = await publicClient(env, network);
    const hash = await wc.sendTransaction({ to: getAddress(to), value: wei, chain: wc.chain, account: from });
    const receipt = await pc.waitForTransactionReceipt({ hash, timeout: 90_000 });
    if (receipt.status !== 'success') throw new Error(`${network} native send ${hash} failed`);
    return { txHash: hash };
  });
}

/** Gas a single ERC-20 transfer from `from` is expected to cost, with a 50% buffer. */
export async function erc20TransferGasCost(env: EnvBag, network: NetworkId, token: TokenContractRef, from: string, to: string, rawAmount: bigint): Promise<bigint> {
  const pc = await publicClient(env, network);
  let gas: bigint;
  try {
    gas = await pc.estimateContractGas({ address: getAddress(token.address), abi: erc20Abi, functionName: 'transfer', args: [getAddress(to), rawAmount], account: getAddress(from) });
  } catch {
    gas = 90_000n;
  }
  const fees = await pc.estimateFeesPerGas().catch(async () => ({ maxFeePerGas: await pc.getGasPrice() }));
  const price = ('maxFeePerGas' in fees && fees.maxFeePerGas) ? fees.maxFeePerGas : await pc.getGasPrice();
  return (gas * price * 3n) / 2n;
}

/**
 * Sign (but do not send) an ERC-20 transfer. Returns the tx hash and the raw signed tx, so the caller can
 * persist both before broadcasting: a crash then leads to rebroadcasting the same tx, never a second payment.
 */
export async function signErc20Transfer(
  env: EnvBag, network: NetworkId, from: LocalAccount, token: TokenContractRef, to: string, rawAmount: bigint,
): Promise<{ hash: Hex; serialized: Hex }> {
  const wc = await walletClient(env, network, from);
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [getAddress(to), rawAmount] });
  const request = await wc.prepareTransactionRequest({ to: getAddress(token.address), data, account: from, chain: wc.chain });
  const serialized = (await from.signTransaction(request as never)) as Hex;
  return { hash: keccak256(serialized), serialized };
}

/** Broadcast a signed tx. "already known" / "nonce too low" are swallowed: the caller checks the receipt. */
export async function broadcastRaw(env: EnvBag, network: NetworkId, serialized: Hex): Promise<void> {
  const pc = await publicClient(env, network);
  try {
    await pc.sendRawTransaction({ serializedTransaction: serialized });
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('already known') || msg.includes('nonce too low') || msg.includes('already imported') || msg.includes('known transaction')) return;
    throw err;
  }
}

/**
 * True when a signed tx can never land: its nonce was used by another tx at least `depth` blocks ago and the
 * chain has no receipt for it. Any RPC doubt throws or returns false, so the caller keeps waiting.
 */
export async function isTxSuperseded(env: EnvBag, network: NetworkId, from: Address, serialized: Hex, hash: Hex, depth = 50n): Promise<boolean> {
  const { nonce } = parseTransaction(serialized);
  if (nonce === undefined) return false;
  const pc = await publicClient(env, network);
  const head = await pc.getBlockNumber({ cacheTime: 0 });
  if (head <= depth) return false;
  const used = await pc.getTransactionCount({ address: from, blockNumber: head - depth });
  if (used <= nonce) return false;
  return (await txStatus(env, network, hash)) === 'pending';
}

export async function txStatus(env: EnvBag, network: NetworkId, hash: Hex): Promise<'success' | 'reverted' | 'pending'> {
  const pc = await publicClient(env, network);
  try {
    const r = await pc.getTransactionReceipt({ hash });
    return r.status === 'success' ? 'success' : 'reverted';
  } catch (err) {
    if (err instanceof TransactionReceiptNotFoundError) return 'pending';
    throw err;
  }
}

export function isEvmAddress(s: string): boolean {
  return isAddress(s, { strict: false });
}

export type { TokenId };
export { formatUnits, recoverMessageAddress } from 'viem';
