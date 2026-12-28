/**
 * Environment, validated with Zod on boot. Fails fast on bad config.
 * In PAPER_MODE missing secrets get safe, clearly-fake dev defaults (with a warning).
 * Outside paper mode in production the secrets are required.
 */
import { z } from 'zod';

const bool = (def: boolean) =>
  z.preprocess((v) => {
    if (v === undefined || v === '') return def;
    if (typeof v === 'string') return ['1', 'true', 'yes', 'on'].includes(v.trim().toLowerCase());
    return v;
  }, z.boolean());

const optStr = z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().optional());

const Schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PAPER_MODE: bool(true),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    WEB_URL: z.string().url().default('http://localhost:3000'),
    API_URL: z.string().url().default('http://localhost:4000'),
    PORT: z.coerce.number().int().positive().default(4000),
    CORS_ORIGINS: z.string().default(''),
    SENTRY_DSN: optStr,
    DATABASE_URL: optStr,
    REDIS_URL: optStr,
    SESSION_SECRET: optStr,
    APP_ENCRYPTION_KEY: optStr,
    PHONE_HASH_PEPPER: optStr,
    COOKIE_DOMAIN: optStr,
    OAUTH_REDIRECT_BASE: optStr,
    ONRAMP_PROVIDER: z.string().default('mock'),
    OFFRAMP_PROVIDER: z.string().default('mock'),
    CARD_ISSUER: z.string().default('mock'),
    KYC_PROVIDER: z.string().default('mock'),
    OTP_PROVIDER: z.string().default('mock'),
    EMAIL_PROVIDER: z.string().default('mock'),
    PUSH_PROVIDER: z.string().default('mock'),
    /** Comma-separated ISO alpha-2 list; empty = use the default from @okxmoney/shared */
    BLOCKED_COUNTRIES: optStr,
    OKXMONEY_TOKEN_ADDRESS: optStr,
    OKXMONEY_TOKEN_CHAIN: z.string().default('xlayer'),
    BUYBACK_THRESHOLD_USD: z.string().default('100'),
    ADMIN_BOOTSTRAP_EMAIL: optStr,
  })
  .passthrough();

const DEV_DEFAULTS = {
  SESSION_SECRET: 'paper-mode-dev-session-secret-not-for-production-000000',
  APP_ENCRYPTION_KEY: 'paper-mode-dev-encryption-key-not-for-production-00000',
  PHONE_HASH_PEPPER: 'paper-mode-dev-pepper',
} as const;

const PLACEHOLDER = /^change-me/i;

export type Env = z.infer<typeof Schema> & {
  SESSION_SECRET: string;
  APP_ENCRYPTION_KEY: string;
  PHONE_HASH_PEPPER: string;
  OAUTH_REDIRECT_BASE: string;
  corsOrigins: string[];
  isProd: boolean;
};

export function loadEnv(source: Record<string, string | undefined> = process.env, warn: (msg: string) => void = (m) => console.warn(m)): Env {
  const parsed = Schema.safeParse(source);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${msg}`);
  }
  const e = parsed.data;
  const isProd = e.NODE_ENV === 'production';
  const out: Record<string, unknown> = { ...e };
  for (const key of Object.keys(DEV_DEFAULTS) as (keyof typeof DEV_DEFAULTS)[]) {
    const val = e[key];
    const missing = !val || PLACEHOLDER.test(val);
    if (missing) {
      if (isProd && !e.PAPER_MODE) throw new Error(`Invalid environment: ${key} is required in production (non-paper mode)`);
      if (e.NODE_ENV !== 'test') warn(`[env] ${key} not set; using an insecure paper-mode default. Set it before handling real money.`);
      out[key] = DEV_DEFAULTS[key];
    } else if (isProd && !e.PAPER_MODE && val.length < 32) {
      throw new Error(`Invalid environment: ${key} must be at least 32 characters in production`);
    }
  }
  if (isProd && !e.PAPER_MODE && !e.DATABASE_URL) throw new Error('Invalid environment: DATABASE_URL is required in production');
  if (isProd && !e.PAPER_MODE && !e.REDIS_URL) throw new Error('Invalid environment: REDIS_URL is required in production (rate limits, queues)');
  out.OAUTH_REDIRECT_BASE = e.OAUTH_REDIRECT_BASE ?? e.API_URL;
  out.corsOrigins = Array.from(new Set([e.WEB_URL, ...e.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)].map((o) => o.replace(/\/$/, ''))));
  out.isProd = isProd;
  return out as Env;
}

export const env: Env = loadEnv();
