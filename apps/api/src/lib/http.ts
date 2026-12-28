import type { FastifyRequest } from 'fastify';
import type { z, ZodTypeAny } from 'zod';
import { BLOCKED_COUNTRIES } from '@smoney/shared';
import { env } from '../env';
import { AppError } from './errors';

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

/** Country hint from common CDN headers (Vercel / Cloudflare). */
export function requestCountry(request: FastifyRequest): string | null {
  const h = request.headers['x-vercel-ip-country'] ?? request.headers['cf-ipcountry'];
  const v = Array.isArray(h) ? h[0] : h;
  return v && /^[A-Z]{2}$/i.test(v) ? v.toUpperCase() : null;
}

export function maskHandle(handle: string): string {
  if (handle.length <= 3) return `${handle[0] ?? ''}••`;
  return `${handle.slice(0, 2)}${'•'.repeat(Math.min(4, handle.length - 3))}${handle.slice(-1)}`;
}

export function maskPhone(phone: string): string {
  return `${phone.slice(0, 4)}••••${phone.slice(-4)}`;
}
