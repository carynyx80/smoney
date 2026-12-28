export const APP_NAME = 'Okxmoney';
export const TICKER = '$SMY';
/**
 * $SMY launch on X Layer. `at: null` = no date announced yet: the site then says "date to be announced" and never "live".
 * To announce one, set all three, e.g. at: '2027-02-01T14:00:00Z', label: '1 February 2027, 2:00 PM UTC', short: 'Feb 1 · 2:00 PM UTC'.
 */
export const TOKEN_LAUNCH: { at: string | null; label: string; short: string; chain: string } = {
  at: null, label: 'a date to be announced', short: 'Date to be announced', chain: 'X Layer',
};
export const CLAIM_TTL_DAYS = 30;
export const OTP = { ttlMinutes: 10, maxAttempts: 5, maxSendsPerHour: 3, length: 6 } as const;
export const LOOKUP = { providerTimeoutMs: 1800, globalTimeoutMs: 2500, cacheTtlSeconds: 600, perUserPerMinute: 30, debounceMs: 250 } as const;
export const API_RATE_LIMIT_PER_MIN = 120;
export const WEBHOOK_TOLERANCE_SECONDS = 300;
export const CHECKOUT_APPROVAL_MINUTES = 10;
export const CARD_REVEAL_SECONDS = 60;
export const BUYBACK_THRESHOLD_USD = '100';
export const BURN_ADDRESS = '0x000000000000000000000000000000000000dEaD';
/** The name contains "OKX", so say plainly that this is a separate product. Shown in the footer and at sign-in. */
export const AFFILIATION_NOTE = 'Okxmoney is an independent project. It is not made by, affiliated with or endorsed by OKX.';
export const COMPLIANCE_NOTE = 'Okxmoney is software, not a bank. Cash-out and cards are provided by licensed partners and may need ID verification.';
/** Sanctions / blocked countries (ISO-3166 alpha-2). Configurable. */
export const BLOCKED_COUNTRIES = ['KP', 'IR', 'CU', 'SY', 'RU', 'BY'] as const;
export const SEED_DEMO_NAMES = ['jordanlee', 'maria', 'maria.lopez', 'tunde', 'ada', 'kofi', 'lena', 'devon'];
