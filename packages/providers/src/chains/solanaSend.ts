/**
 * Solana withdrawals: USDC/USDT from the Solana hot wallet (SOLANA_HOT_WALLET_SECRET_KEY) to a user's wallet.
 * Same lifecycle as EVM: sign -> persist the signed tx -> broadcast -> follow its status. A signed Solana tx
 * is only valid while its blockhash is (~60-90 s), so "expired" means it can never land and may be re-signed.
 */
import type { TokenId } from '@okxmoney/shared';
import { envStr, requireEnv, type EnvBag } from '../util';
import { JsonRpc } from './evm';
import { SOLANA_MINTS } from './solana';
import { associatedTokenAddress, blockhashOf, buildSplTransfer, keypairFromSecret, signTransaction, TOKEN_PROGRAM, type SolanaKeypair } from './solanaTx';

const rpc = (env: EnvBag) => new JsonRpc(requireEnv(env, 'Solana', ['RPC_SOLANA']).RPC_SOLANA, 'Solana');
export const solanaMint = (env: EnvBag, token: TokenId) => envStr(env, `SOLANA_MINT_${token}`) ?? SOLANA_MINTS[token];
/** USDC and USDT on Solana both have 6 decimals. */
export const SOLANA_TOKEN_DECIMALS = 6;

export function hasSolanaHotWallet(env: EnvBag): boolean {
  return Boolean(envStr(env, 'SOLANA_HOT_WALLET_SECRET_KEY'));
}
export function solanaHotWallet(env: EnvBag): SolanaKeypair {
  return keypairFromSecret(requireEnv(env, 'Solana withdrawals', ['SOLANA_HOT_WALLET_SECRET_KEY']).SOLANA_HOT_WALLET_SECRET_KEY);
}

/** Raw token balance of `owner`'s associated token account (0 if it does not exist). */
export async function solanaTokenBalance(env: EnvBag, owner: string, token: TokenId): Promise<bigint> {
  const ata = associatedTokenAddress(owner, solanaMint(env, token));
  try {
    const r = await rpc(env).call<{ value: { amount: string } }>('getTokenAccountBalance', [ata, { commitment: 'confirmed' }]);
    return BigInt(r.value.amount);
  } catch (err) {
    if (/could not find account|Invalid param/i.test(String(err))) return 0n;
    throw err;
  }
}

/** SOL balance in lamports (fees and token-account rent come from it). */
export async function solanaLamports(env: EnvBag, owner: string): Promise<bigint> {
  const r = await rpc(env).call<{ value: number }>('getBalance', [owner, { commitment: 'confirmed' }]);
  return BigInt(r.value);
}

/**
 * Refuse destinations that are token accounts (people paste their USDC account instead of their wallet):
 * an ATA owned by a token account would strand the funds.
 */
export async function solanaDestinationProblem(env: EnvBag, to: string): Promise<string | null> {
  const r = await rpc(env).call<{ value: { owner: string } | null }>('getAccountInfo', [to, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]);
  if (r.value && r.value.owner === TOKEN_PROGRAM) return 'That is a token account. Paste your Solana wallet address instead.';
  return null;
}

export async function solanaSignTransfer(env: EnvBag, hot: SolanaKeypair, token: TokenId, to: string, rawAmount: bigint): Promise<{ hash: string; serialized: string }> {
  const { value } = await rpc(env).call<{ value: { blockhash: string } }>('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const priority = envStr(env, 'SOLANA_PRIORITY_MICROLAMPORTS');
  const { message } = buildSplTransfer({
    from: hot.address, to, mint: solanaMint(env, token), amount: rawAmount, decimals: SOLANA_TOKEN_DECIMALS,
    recentBlockhash: value.blockhash, ...(priority ? { priorityMicroLamports: BigInt(priority) } : {}),
  });
  const { signature, serialized } = signTransaction(message, hot);
  return { hash: signature, serialized };
}

/** Send (or resend) a signed transaction. "Already processed" is success. */
export async function solanaBroadcast(env: EnvBag, serialized: string): Promise<void> {
  try {
    await rpc(env).call<string>('sendTransaction', [serialized, { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 5 }]);
  } catch (err) {
    if (/already been processed|AlreadyProcessed/i.test(String(err))) return;
    throw err;
  }
}

/**
 * success: finalized without error. reverted: landed with an error (no tokens moved).
 * expired: not found and its blockhash can no longer land, so it never will. pending: otherwise.
 */
export async function solanaTxStatus(env: EnvBag, signature: string, serialized: string): Promise<'success' | 'reverted' | 'pending' | 'expired'> {
  const c = rpc(env);
  const look = async () => (await c.call<{ value: ({ err: unknown; confirmationStatus: string } | null)[] }>('getSignatureStatuses', [[signature], { searchTransactionHistory: true }])).value[0];
  const s = await look();
  if (s) {
    if (s.err) return 'reverted';
    return s.confirmationStatus === 'finalized' ? 'success' : 'pending';
  }
  const valid = await c.call<{ value: boolean }>('isBlockhashValid', [blockhashOf(serialized), { commitment: 'confirmed' }]);
  if (valid.value) return 'pending';
  // Blockhash expired: look once more so a just-landed tx is never mistaken for an expired one.
  const again = await look();
  if (again) return again.err ? 'reverted' : again.confirmationStatus === 'finalized' ? 'success' : 'pending';
  return 'expired';
}
