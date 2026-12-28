import { BLOCKED_COUNTRIES, quoteOnRamp } from '@okxmoney/shared';
import type { OnRampEvent, OnRampMethod, OnRampProvider, OnRampQuote, OnRampSession } from '../types';
import { MOCK_FX } from '../offramp/data';
import { makeId } from '../util';

export const ONRAMP_METHODS: OnRampMethod[] = ['apple_pay', 'google_pay', 'card', 'bank_transfer'];
export const QUOTE_TTL_MS = 2 * 60_000;

/** Fiat amount the user pays, in `currency`, rounded up to cents. */
export function fiatFor(microUsd: bigint, currency: string): number {
  const rate = MOCK_FX[currency.toUpperCase()] ?? 1;
  return Math.ceil((Number(microUsd) / 1e6) * rate * 100) / 100;
}

/** Instant-success on-ramp with deterministic quotes (1.5% + $0.30 provider fee, Okxmoney spread from fees.ts). */
export class MockOnRamp implements OnRampProvider {
  readonly name = 'mock-onramp';
  readonly mode = 'mock' as const;
  private orders = new Map<string, { amountUsdc: bigint; status: OnRampEvent['status'] }>();

  supports(country: string, _method: OnRampMethod): boolean {
    return !(BLOCKED_COUNTRIES as readonly string[]).includes(country.toUpperCase());
  }

  async getQuote(amountUsdc: bigint, currency: string, method: OnRampMethod, _country: string): Promise<OnRampQuote> {
    if (amountUsdc <= 0n) throw new Error('amount must be positive');
    const q = quoteOnRamp(amountUsdc);
    return {
      id: makeId('mock_orq'),
      provider: this.name,
      amountUsdc,
      youPayFiat: fiatFor(q.youPay, currency),
      fiatCurrency: currency.toUpperCase(),
      providerFee: q.providerFee,
      okxmoneySpread: q.okxmoneySpread,
      method,
      expiresAt: new Date(Date.now() + QUOTE_TTL_MS),
    };
  }

  async createSession(_userId: string, quote: OnRampQuote): Promise<OnRampSession> {
    const providerOrderId = makeId('mock_order');
    this.orders.set(providerOrderId, { amountUsdc: quote.amountUsdc, status: 'completed' });
    return { providerOrderId, hostedUrl: null, widgetToken: null };
  }

  /** Body: `{ "events": [{ providerEventId, providerOrderId, status, amountUsdc: "50000000" }] }` */
  async handleWebhook(rawBody: string): Promise<OnRampEvent[]> {
    const body = JSON.parse(rawBody) as { events?: { providerEventId: string; providerOrderId: string; status: OnRampEvent['status']; amountUsdc: string | number }[] };
    return (body.events ?? []).map((e) => ({ providerEventId: e.providerEventId, providerOrderId: e.providerOrderId, status: e.status, amountUsdc: BigInt(e.amountUsdc) }));
  }

  async getStatus(providerOrderId: string): Promise<OnRampEvent['status']> {
    return this.orders.get(providerOrderId)?.status ?? 'completed';
  }
}
