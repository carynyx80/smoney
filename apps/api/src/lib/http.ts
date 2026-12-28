import type { FastifyRequest } from 'fastify';
import type { z, ZodTypeAny } from 'zod';
// @ts-expect-error the package ships no types
import geoipData from 'geoip-country';
import { BLOCKED_COUNTRIES } from '@okxmoney/shared';
import { env } from '../env';
import { AppError } from './errors';

const geoip = geoipData as { lookup(ip: string): { country: string } | null };

/** Zod parse; a ZodError becomes a 400 `validation_error` in the error handler. */
export function parse<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  return schema.parse(data ?? {});
}

/** Separate rate-limit budgets (per API key, else per user, else per IP). Use as `config: { rateLimit: RATE_LIMITS.x }`. */
export const RATE_LIMITS = {
  auth: { max: 20, timeWindow: '1 minute' },
  lookup: { max: 30, timeWindow: '1 minute' },
  claim: { max: 10, timeWindow: '1 minute' },
  otp: { max: 5, timeWindow: '10 minutes' },
  payments: { max: 30, timeWindow: '1 minute' },
  cashout: { max: 10, timeWindow: '1 minute' },
  webhookTest: { max: 10, timeWindow: '1 minute' },
} as const;
export const API_KEY_PER_MINUTE = 120;
export const DEFAULT_PER_MINUTE = 600;

export function blockedCountries(): string[] {
  return env.BLOCKED_COUNTRIES ? env.BLOCKED_COUNTRIES.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean) : [...BLOCKED_COUNTRIES];
}

export function isBlockedCountry(country: string | null | undefined): boolean {
  return Boolean(country && blockedCountries().includes(country.toUpperCase()));
}

export function assertCountryAllowed(country: string | null | undefined): void {
  if (isBlockedCountry(country)) throw new AppError(403, 'country_blocked', 'Okxmoney is not available in your country.');
}

/**
 * Country of the caller's IP, from the bundled GeoLite2 data (created by MaxMind, https://www.maxmind.com).
 * Railway sends no country header, and one sent by the client could be faked, so headers are not used.
 */
export function requestCountry(request: Pick<FastifyRequest, 'ip'>): string | null {
  return geoip.lookup(request.ip)?.country || null;
}

export function maskHandle(handle: string): string {
  if (handle.length <= 3) return `${handle[0] ?? ''}••`;
  return `${handle.slice(0, 2)}${'•'.repeat(Math.min(4, handle.length - 3))}${handle.slice(-1)}`;
}

export function maskPhone(phone: string): string {
  return `${phone.slice(0, 4)}••••${phone.slice(-4)}`;
}
