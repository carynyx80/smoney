export const APP_NAME = 'Okxmoney';
export const TICKER = '$OMY';
/**
 * $OMY on X Layer, live since `at`. `address` is the one official contract, shown across the site and used by the API
 * unless OKXMONEY_TOKEN_ADDRESS overrides it. `symbol` is what the contract itself reports, so it is what wallets display.
 */
export const TOKEN_LAUNCH: { at: string; label: string; chain: string; address: string; symbol: string } = {
  at: '2026-12-28T16:30:41Z', label: '28 December 2026', chain: 'X Layer',
  address: '0x03796087Fad40A22C25B3000e2284A90eBa1f204', symbol: 'okxmoney',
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
