/**
 * WhatsApp / phone OTP. 6 digits, valid 10 minutes, 5 attempts, 3 sends per hour per number.
 * Codes are HMAC-hashed at rest and compared in constant time. Phones are only stored hashed.
 */
import { randomInt } from 'node:crypto';
import { prisma } from '@okxmoney/db';
import { normalisePhone, OTP } from '@okxmoney/shared';
import { env } from '../env';
import { AppError } from '../lib/errors';
import { hashPhone, hmacSha256, safeEqual } from '../lib/crypto';

export function hashOtp(phoneHash: string, code: string): string {
  return hmacSha256(env.PHONE_HASH_PEPPER, `otp:${phoneHash}:${code}`);
}

export function generateOtpCode(): string {
  return String(randomInt(0, 10 ** OTP.length)).padStart(OTP.length, '0');
}

export interface ChallengeLike { codeHash: string; attempts: number; expiresAt: Date; consumedAt: Date | null; phoneHash: string }
export type OtpDecision = 'ok' | 'wrong' | 'expired' | 'locked' | 'consumed';

/** Pure decision for a verification attempt (call BEFORE incrementing attempts). */
export function decideOtp(ch: ChallengeLike, code: string, now = new Date()): OtpDecision {
  if (ch.consumedAt) return 'consumed';
  if (ch.expiresAt <= now) return 'expired';
  if (ch.attempts >= OTP.maxAttempts) return 'locked';
  return safeEqual(hashOtp(ch.phoneHash, code), ch.codeHash) ? 'ok' : 'wrong';
}

export async function startOtp(rawPhone: string, purpose: string, opts: { escrowId?: string } = {}): Promise<{ sent: true; expiresAt: string; devCode?: string }> {
  const phone = normalisePhone(rawPhone);
  if (!phone) throw new AppError(400, 'validation_error', 'Enter a phone number with country code, like +234 801 234 5678.');
  const phoneHash = hashPhone(phone);
  const since = new Date(Date.now() - 60 * 60 * 1000);
  const recent = await prisma.otpChallenge.count({ where: { phoneHash, createdAt: { gte: since } } });
  if (recent >= OTP.maxSendsPerHour) throw new AppError(429, 'otp_rate_limited', 'Too many codes sent to this number. Try again in an hour.');
  const code = generateOtpCode();
  const expiresAt = new Date(Date.now() + OTP.ttlMinutes * 60 * 1000);
  await prisma.otpChallenge.create({ data: { phoneHash, codeHash: hashOtp(phoneHash, code), purpose, escrowId: opts.escrowId ?? null, expiresAt } });
  const { providers } = await import('../lib/providers');
  await providers.otp.send(phone, code);
  return { sent: true, expiresAt: expiresAt.toISOString(), ...(env.PAPER_MODE ? { devCode: code } : {}) };
}

/**
 * Verify the latest open challenge for (phoneHash, purpose[, escrowId]). Throws on failure.
 * Attempts are incremented atomically, so parallel guesses cannot exceed the limit.
 */
export async function verifyOtp(where: { phoneHash?: string; escrowId?: string; purpose: string }, code: string): Promise<{ phoneHash: string }> {
  if (!/^\d{6}$/.test(code)) throw new AppError(400, 'otp_invalid', 'Enter the 6-digit code.');
  const ch = await prisma.otpChallenge.findFirst({
    where: { purpose: where.purpose, consumedAt: null, ...(where.phoneHash ? { phoneHash: where.phoneHash } : {}), ...(where.escrowId ? { escrowId: where.escrowId } : {}) },
    orderBy: { createdAt: 'desc' },
  });
  if (!ch) throw new AppError(400, 'otp_invalid', 'That code is not valid. Request a new one.');
  const decision = decideOtp(ch, code);
  if (decision === 'expired') throw new AppError(400, 'otp_expired', 'That code expired. Request a new one.');
  if (decision === 'locked') throw new AppError(429, 'otp_locked', 'Too many wrong codes. Request a new one.');
  if (decision === 'consumed') throw new AppError(400, 'otp_invalid', 'That code was already used.');
  const bumped = await prisma.otpChallenge.updateMany({ where: { id: ch.id, attempts: { lt: OTP.maxAttempts }, consumedAt: null }, data: { attempts: { increment: 1 } } });
  if (bumped.count !== 1) throw new AppError(429, 'otp_locked', 'Too many wrong codes. Request a new one.');
  if (decision === 'wrong') {
    const left = Math.max(0, OTP.maxAttempts - (ch.attempts + 1));
    throw new AppError(400, 'otp_invalid', left > 0 ? `Wrong code. ${left} attempt${left === 1 ? '' : 's'} left.` : 'Too many wrong codes. Request a new one.');
  }
  const consumed = await prisma.otpChallenge.updateMany({ where: { id: ch.id, consumedAt: null }, data: { consumedAt: new Date() } });
  if (consumed.count !== 1) throw new AppError(400, 'otp_invalid', 'That code was already used.');
  return { phoneHash: ch.phoneHash };
}
