/**
 * Linked wallets: a user proves they own a wallet by signing a one-time message. EVM wallets (personal_sign) are the
 * airdrop prize wallets (paid on X Layer); both EVM and Solana wallets (ed25519 signMessage) credit direct USDC deposits.
 */
import { randomBytes } from 'node:crypto';
import { prisma } from '@okxmoney/db';
import { CHAINS } from '@okxmoney/shared';
import { hotWallet, isEvmAddress, isSolanaAddress, recoverMessageAddress, verifySolanaSignature } from '@okxmoney/providers';
import { providerEnv } from '../../lib/providers';
import { redis } from '../../lib/redis';
import { AppError } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { directAddress } from './deposits';

const CHALLENGE_TTL_SEC = 10 * 60;
const MAX_WALLETS = 10;
const key = (userId: string, address: string) => `wallet-link:${userId}:${address}`;

function normalise(address: string): string {
  const a = address.trim();
  if (isSolanaAddress(a)) return a; // base58 is case-sensitive
  if (!isEvmAddress(a)) throw new AppError(400, 'invalid_address', 'That does not look like a wallet address. Paste your X Layer (0x…) address.');
  return a.toLowerCase();
}

/** Company and hot wallets can never be linked to a user. */
function reserved(): Set<string> {
  const out = new Set<string>();
  for (const c of CHAINS) { const a = directAddress(c.id); if (a) out.add(c.kind === 'evm' ? a.toLowerCase() : a); }
  try { out.add(hotWallet(providerEnv as Record<string, string | undefined>).address.toLowerCase()); } catch { /* no hot wallet */ }
  return out;
}

export function serializeWallet(w: { id: string; address: string; label: string | null; createdAt: Date }) {
  return { id: w.id, address: w.address, label: w.label, createdAt: w.createdAt.toISOString() };
}

export async function listWallets(userId: string) {
  const rows = await prisma.linkedWallet.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
  return { items: rows.map(serializeWallet) };
}

/** Step 1: the exact text to sign. Stored for 10 minutes; one use. */
export async function walletChallenge(userId: string, handle: string, rawAddress: string) {
  const address = normalise(rawAddress);
  if (reserved().has(address)) throw new AppError(400, 'reserved_address', 'That is the Okxmoney company wallet. Link the wallet you send from.');
  const message = [
    'Okxmoney: link this wallet to my account',
    `Account: @${handle}`,
    `Wallet: ${address}`,
    `Nonce: ${randomBytes(12).toString('hex')}`,
    `Issued: ${new Date().toISOString()}`,
    'Signing is free and does not move any funds.',
  ].join('\n');
  await redis.set(key(userId, address), message, 'EX', CHALLENGE_TTL_SEC);
  return { address, message, expiresInSec: CHALLENGE_TTL_SEC };
}

/** Step 2: check the signature recovers to the wallet, then link it. */
export async function linkWallet(userId: string, input: { address: string; signature: string; label?: string }) {
  const address = normalise(input.address);
  const message = await redis.get(key(userId, address));
  if (!message) throw new AppError(400, 'challenge_expired', 'That signing request expired. Start again.');
  const sig = input.signature.trim();
  if (isSolanaAddress(address)) {
    if (!verifySolanaSignature(address, message, sig)) throw new AppError(400, 'invalid_signature', 'That signature does not match this wallet and message.');
  } else {
    if (!/^0x[0-9a-fA-F]{130}$/.test(sig)) throw new AppError(400, 'invalid_signature', 'That signature is not valid. Copy the full 0x… signature.');
    let signer: string;
    try { signer = (await recoverMessageAddress({ message, signature: sig as `0x${string}` })).toLowerCase(); } catch { throw new AppError(400, 'invalid_signature', 'That signature is not valid.'); }
    if (signer !== address) throw new AppError(400, 'signature_mismatch', 'That signature was made by a different wallet.');
  }
  await redis.del(key(userId, address));
  const taken = await prisma.linkedWallet.findUnique({ where: { address } });
  if (taken) {
    if (taken.userId === userId) return serializeWallet(taken);
    throw new AppError(409, 'wallet_taken', 'That wallet is already linked to another Okxmoney account.');
  }
  if ((await prisma.linkedWallet.count({ where: { userId } })) >= MAX_WALLETS) throw new AppError(400, 'too_many_wallets', `You can link up to ${MAX_WALLETS} wallets.`);
  const row = await prisma.linkedWallet.create({ data: { userId, address, label: input.label?.trim().slice(0, 40) || null } });
  await audit({ actorId: userId, action: 'wallet.linked', target: row.id, after: { address } }).catch(() => undefined);
  return serializeWallet(row);
}

export async function unlinkWallet(userId: string, id: string) {
  const row = await prisma.linkedWallet.findFirst({ where: { id, userId } });
  if (!row) throw new AppError(404, 'not_found', 'Wallet not found.');
  await prisma.linkedWallet.delete({ where: { id: row.id } });
  await audit({ actorId: userId, action: 'wallet.unlinked', target: row.id, before: { address: row.address } }).catch(() => undefined);
  return { ok: true };
}
