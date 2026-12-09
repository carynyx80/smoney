export const APP_NAME = 'Smoney';
export const TICKER = '$SMONEY';
export const CLAIM_TTL_DAYS = 30;
export const OTP = { ttlMinutes: 10, maxAttempts: 5, maxSendsPerHour: 3, length: 6 } as const;
export const LOOKUP = { providerTimeoutMs: 1800, globalTimeoutMs: 2500, cacheTtlSeconds: 600, perUserPerMinute: 30, debounceMs: 250 } as const;
export const API_RATE_LIMIT_PER_MIN = 120;
export const WEBHOOK_TOLERANCE_SECONDS = 300;
export const CHECKOUT_APPROVAL_MINUTES = 10;
export const CARD_REVEAL_SECONDS = 60;
export const BUYBACK_THRESHOLD_USD = '100';
export const BURN_ADDRESS = '0x000000000000000000000000000000000000dEaD';
export const COMPLIANCE_NOTE = 'Smoney is software, not a bank. Cash-out and cards are provided by licensed partners and may need ID verification.';
/** Sanctions / blocked countries (ISO-3166 alpha-2). Configurable. */
export const BLOCKED_COUNTRIES = ['KP', 'IR', 'CU', 'SY', 'RU', 'BY'] as const;
export const SEED_DEMO_NAMES = ['jordanlee', 'maria', 'maria.lopez', 'tunde', 'ada', 'kofi', 'lena', 'devon'];
