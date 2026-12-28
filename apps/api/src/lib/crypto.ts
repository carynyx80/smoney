import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { normalisePhone } from '@okxmoney/shared';
import { env } from '../env';

function encKey(): Buffer {
  const raw = env.APP_ENCRYPTION_KEY;
  // 64 hex chars = raw 32-byte key; anything else is stretched with sha256.
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
  return createHash('sha256').update(raw).digest();
}

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encKey(), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

export function decrypt(blob: string): string {
  const [v, iv, tag, ct] = blob.split('.');
  if (v !== 'v1' || !iv || !tag || ct === undefined) throw new Error('Unsupported ciphertext');
  const decipher = createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function hmacSha256(secret: string, input: string): string {
  return createHmac('sha256', secret).update(input).digest('hex');
}

/** URL-safe random token. 32 bytes = 256 bits. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Peppered HMAC of the normalised phone. Phones are never stored in plain text. */
export function hashPhone(phone: string): string {
  const n = normalisePhone(phone) ?? phone;
  return hmacSha256(env.PHONE_HASH_PEPPER, `phone:${n}`);
}

/** Constant-time compare that is also safe for strings of different length. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(String(a)).digest();
  const hb = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

/** Returns the `Okxmoney-Signature` header value: `t=<unix>,v1=<hmac hex of "t.body">`. */
export function signWebhook(secret: string, ts: number, body: string): string {
  return `t=${ts},v1=${hmacSha256(secret, `${ts}.${body}`)}`;
}

/**
 * Verify a `Okxmoney-Signature` header. Rejects anything older (or newer) than toleranceSec.
 * `now` is a unix time in seconds or milliseconds (auto-detected); defaults to Date.now().
 */
export function verifyWebhookSignature(secret: string, header: string | undefined | null, body: string, toleranceSec = 300, now: number = Date.now()): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(
    header.split(',').map((kv) => {
      const i = kv.indexOf('=');
      return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()];
    }),
  ) as Record<string, string>;
  const ts = Number(parts.t);
  const sig = parts.v1;
  if (!Number.isFinite(ts) || !sig) return false;
  const nowSec = now > 1e12 ? Math.floor(now / 1000) : Math.floor(now);
  if (Math.abs(nowSec - ts) > toleranceSec) return false;
  return safeEqual(hmacSha256(secret, `${ts}.${body}`), sig);
}

/** PKCE S256 challenge for a verifier. */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

/** Stable JSON (sorted keys) for request hashing. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}
