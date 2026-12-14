/**
 * Minimal Solana transaction support for SPL stablecoin transfers, with no SDK:
 *   - ed25519 keypairs from a wallet export (base58 or JSON byte array), signing via node:crypto
 *   - program-derived addresses and associated token accounts (ATA)
 *   - legacy message compilation and wire serialization
 *   - SPL transfers parsed out of `getTransaction(..., jsonParsed)` results (deposit detection)
 * Only the classic SPL Token program is supported (USDC and USDT on Solana both use it).
 */
import { createPrivateKey, createPublicKey, sign as edSign, createHash } from 'node:crypto';
import { base58Decode, base58Encode } from '../util';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const SYSTEM_PROGRAM = '11111111111111111111111111111111';
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';

// ---------------------------------------------------------------- ed25519 curve check (for PDAs)

const P = 2n ** 255n - 19n;
const mod = (a: bigint) => { const r = a % P; return r >= 0n ? r : r + P; };
function powMod(b: bigint, e: bigint): bigint {
  let r = 1n; b = mod(b);
  while (e > 0n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n; }
  return r;
}
const D = mod(-121665n * powMod(121666n, P - 2n));

/** True when 32 bytes decompress to a point on ed25519 (same rule as curve25519-dalek). PDAs must be off the curve. */
export function isOnCurve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i]! & 0x7f : bytes[i]!);
  y = mod(y);
  const y2 = (y * y) % P;
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  const x2 = (u * powMod(v, P - 2n)) % P;
  if (x2 === 0n) return true;
  return powMod(x2, (P - 1n) / 2n) === 1n;
}

export function findProgramAddress(seeds: Uint8Array[], programId: string): { address: string; bump: number } {
  const program = base58Decode(programId);
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash('sha256');
    for (const s of seeds) h.update(s);
    h.update(Buffer.from([bump])).update(program).update('ProgramDerivedAddress');
    const out = h.digest();
    if (!isOnCurve(out)) return { address: base58Encode(out), bump };
  }
  throw new Error('No program address found');
}

/** The associated token account of `owner` for `mint`. */
export function associatedTokenAddress(owner: string, mint: string, tokenProgram = TOKEN_PROGRAM): string {
  return findProgramAddress([base58Decode(owner), base58Decode(tokenProgram), base58Decode(mint)], ATA_PROGRAM).address;
}

// ---------------------------------------------------------------- keypairs

export interface SolanaKeypair { address: string; publicKey: Buffer; sign(message: Buffer): Buffer }

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

/**
 * A keypair from a wallet export: base58 (Phantom/Solflare "export private key", 64 bytes),
 * a JSON byte array (solana-keygen file, 64 bytes), or a bare 32-byte seed in either form.
 */
export function keypairFromSecret(secret: string): SolanaKeypair {
  const t = secret.trim();
  let raw: Buffer;
  try {
    raw = t.startsWith('[') ? Buffer.from(JSON.parse(t) as number[]) : base58Decode(t);
  } catch {
    throw new Error('Solana secret key is not valid base58 or a JSON byte array');
  }
  if (raw.length !== 64 && raw.length !== 32) throw new Error(`Solana secret key must be 64 (or 32) bytes, got ${raw.length}`);
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, raw.subarray(0, 32)]), format: 'der', type: 'pkcs8' });
  const publicKey = Buffer.from((createPublicKey(key).export({ format: 'der', type: 'spki' }) as Buffer).subarray(12));
  if (raw.length === 64 && !publicKey.equals(raw.subarray(32))) throw new Error('Solana secret key does not match its public key');
  return { address: base58Encode(publicKey), publicKey, sign: (m) => edSign(null, m, key) };
}

// ---------------------------------------------------------------- messages

export interface AccountMeta { pubkey: string; isSigner: boolean; isWritable: boolean }
export interface Instruction { programId: string; keys: AccountMeta[]; data: Buffer }

export function compactU16(n: number): Buffer {
  const out: number[] = [];
  for (;;) {
    const b = n & 0x7f;
    n >>= 7;
    if (n === 0) { out.push(b); break; }
    out.push(b | 0x80);
  }
  return Buffer.from(out);
}

/** Compile a legacy message. The fee payer is the first signer. */
export function compileMessage(feePayer: string, instructions: Instruction[], recentBlockhash: string): { message: Buffer; accounts: string[]; numSigners: number } {
  const metas = new Map<string, { signer: boolean; writable: boolean }>();
  const add = (k: string, signer: boolean, writable: boolean) => {
    const m = metas.get(k);
    if (m) { m.signer ||= signer; m.writable ||= writable; } else metas.set(k, { signer, writable });
  };
  add(feePayer, true, true);
  for (const ix of instructions) {
    for (const k of ix.keys) add(k.pubkey, k.isSigner, k.isWritable);
    add(ix.programId, false, false);
  }
  const all = [...metas.entries()];
  const pick = (s: boolean, w: boolean) => all.filter(([k, m]) => k !== feePayer && m.signer === s && m.writable === w).map(([k]) => k);
  const accounts = [feePayer, ...pick(true, true), ...pick(true, false), ...pick(false, true), ...pick(false, false)];
  const numSigners = 1 + pick(true, true).length + pick(true, false).length;
  const header = Buffer.from([numSigners, pick(true, false).length, pick(false, false).length]);
  const index = new Map(accounts.map((k, i) => [k, i]));
  const blockhash = base58Decode(recentBlockhash);
  if (blockhash.length !== 32) throw new Error('Bad recent blockhash');
  const parts: Buffer[] = [header, compactU16(accounts.length), ...accounts.map((k) => base58Decode(k)), blockhash, compactU16(instructions.length)];
  for (const ix of instructions) {
    parts.push(Buffer.from([index.get(ix.programId)!]), compactU16(ix.keys.length), Buffer.from(ix.keys.map((k) => index.get(k.pubkey)!)), compactU16(ix.data.length), ix.data);
  }
  for (const k of accounts) if (base58Decode(k).length !== 32) throw new Error(`Bad account key ${k}`);
  return { message: Buffer.concat(parts), accounts, numSigners };
}

/** Sign a single-signer message: returns the transaction id (base58 signature) and base64 wire bytes. */
export function signTransaction(message: Buffer, signer: SolanaKeypair): { signature: string; serialized: string } {
  const sig = signer.sign(message);
  return { signature: base58Encode(sig), serialized: Buffer.concat([compactU16(1), sig, message]).toString('base64') };
}

/** The recent blockhash inside a serialized single-message legacy transaction. */
export function blockhashOf(serializedBase64: string): string {
  const tx = Buffer.from(serializedBase64, 'base64');
  let o = 0;
  const readCompact = () => { let n = 0, shift = 0; for (;;) { const b = tx[o++]!; n |= (b & 0x7f) << shift; if (!(b & 0x80)) return n; shift += 7; } };
  const sigs = readCompact();
  o += sigs * 64 + 3;
  const keys = readCompact();
  o += keys * 32;
  return base58Encode(tx.subarray(o, o + 32));
}

const u64le = (v: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(v); return b; };
const u32le = (v: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };

export const solanaIx = {
  computeUnitLimit: (units: number): Instruction => ({ programId: COMPUTE_BUDGET_PROGRAM, keys: [], data: Buffer.concat([Buffer.from([2]), u32le(units)]) }),
  computeUnitPrice: (microLamports: bigint): Instruction => ({ programId: COMPUTE_BUDGET_PROGRAM, keys: [], data: Buffer.concat([Buffer.from([3]), u64le(microLamports)]) }),
  /** Create `owner`'s ATA for `mint` if it does not exist (no-op otherwise). */
  createAtaIdempotent: (payer: string, ata: string, owner: string, mint: string): Instruction => ({
    programId: ATA_PROGRAM,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  }),
  transferChecked: (source: string, mint: string, dest: string, owner: string, amount: bigint, decimals: number): Instruction => ({
    programId: TOKEN_PROGRAM,
    keys: [
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: dest, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data: Buffer.concat([Buffer.from([12]), u64le(amount), Buffer.from([decimals])]),
  }),
};

/**
 * One SPL transfer from `from`'s ATA to `to`'s ATA (created if missing, paid by `from`),
 * with a priority fee so it lands under load.
 */
export function buildSplTransfer(opts: { from: string; to: string; mint: string; amount: bigint; decimals: number; recentBlockhash: string; priorityMicroLamports?: bigint }) {
  const source = associatedTokenAddress(opts.from, opts.mint);
  const dest = associatedTokenAddress(opts.to, opts.mint);
  return compileMessage(opts.from, [
    solanaIx.computeUnitLimit(60_000),
    solanaIx.computeUnitPrice(opts.priorityMicroLamports ?? 50_000n),
    solanaIx.createAtaIdempotent(opts.from, dest, opts.to, opts.mint),
    solanaIx.transferChecked(source, opts.mint, dest, opts.from, opts.amount, opts.decimals),
  ], opts.recentBlockhash);
}

// ---------------------------------------------------------------- parsing (deposits)

interface ParsedIx { program?: string; programId?: string; parsed?: { type?: string; info?: Record<string, unknown> } }
export interface ParsedTx {
  meta: { err: unknown; innerInstructions?: { index: number; instructions: ParsedIx[] }[] | null } | null;
  transaction: { signatures: string[]; message: { instructions: ParsedIx[] } };
  slot?: number;
}
export interface SplTransfer { source: string; destination: string; authority: string; amount: bigint; mint: string | null; decimals: number | null; index: number }

/** Every successful SPL Token transfer in a jsonParsed transaction, top-level and inner, in execution order. */
export function splTransfersIn(tx: ParsedTx): SplTransfer[] {
  if (!tx.meta || tx.meta.err) return [];
  const inner = new Map((tx.meta.innerInstructions ?? []).map((g) => [g.index, g.instructions]));
  const ordered: ParsedIx[] = [];
  tx.transaction.message.instructions.forEach((top, i) => { ordered.push(top); ordered.push(...(inner.get(i) ?? [])); });
  const out: SplTransfer[] = [];
  for (const p of ordered) {
    if (p.programId !== TOKEN_PROGRAM || !p.parsed?.info) continue;
    const type = p.parsed.type;
    if (type !== 'transfer' && type !== 'transferChecked') continue;
    const info = p.parsed.info as { source: string; destination: string; authority?: string; multisigAuthority?: string; amount?: string; mint?: string; tokenAmount?: { amount: string; decimals: number } };
    const amount = type === 'transferChecked' ? info.tokenAmount?.amount : info.amount;
    const authority = info.authority ?? info.multisigAuthority;
    if (!amount || !authority) continue;
    out.push({
      source: info.source, destination: info.destination, authority, amount: BigInt(amount),
      mint: info.mint ?? null, decimals: info.tokenAmount?.decimals ?? null, index: out.length,
    });
  }
  return out;
}

/** A Solana transaction signature (base58, 64 bytes) out of a signature or an explorer link. */
export function parseSolanaSignature(input: string): string | null {
  for (const m of input.trim().match(/[1-9A-HJ-NP-Za-km-z]{80,90}/g) ?? []) {
    try { if (base58Decode(m).length === 64) return m; } catch { /* next */ }
  }
  return null;
}
