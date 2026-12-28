import { quoteCashOut } from '@okxmoney/shared';
import type { Bank, Beneficiary, Country, OffRampProvider, OffRampQuote, PayoutEvent, RequiredField } from '../types';
import { makeId } from '../util';
import { MOCK_COUNTRIES, MOCK_FX, countryInfo, toCountry } from './data';

export const OFFRAMP_QUOTE_TTL_MS = 60_000;

/**
 * Fake cash-out partner covering NG, GH, KE, ZA, US, GB, DE/FR/ES, MX, BR, IN, PH.
 * Payout lifecycle: `processing` on create, `sent` after `settleMs` (default 5s).
 * An account name containing "fail" makes the payout end `failed` (to demo auto-refund).
 */
export class MockOffRamp implements OffRampProvider {
  readonly name = 'mock-offramp';
  readonly mode = 'mock' as const;
  readonly countryCodes = MOCK_COUNTRIES.map((c) => c.code);
  private payouts = new Map<string, { createdAt: number; fail: boolean }>();
  constructor(private readonly settleMs = 5_000) {}

  async listCountries(): Promise<Country[]> { return MOCK_COUNTRIES.map(toCountry); }

  async listBanks(country: string): Promise<Bank[]> { return countryInfo(country)?.banks ?? []; }

  async getRequiredFields(country: string): Promise<RequiredField[]> { return countryInfo(country)?.fields ?? []; }

  async getQuote(amountUsdc: bigint, country: string, currency?: string): Promise<OffRampQuote> {
    const info = countryInfo(country);
    if (!info) throw new Error(`Cash-out not available in ${country}`);
    const cur = (currency || info.currency).toUpperCase();
    const fx = MOCK_FX[cur];
    if (!fx) throw new Error(`Unsupported currency ${cur}`);
    const q = quoteCashOut(amountUsdc, fx);
    return {
      id: makeId('mock_offq'), provider: this.name, amountUsdc, feeUsdc: q.fee, fxRate: Number(q.effectiveRate.toFixed(6)),
      receiveAmount: q.receiveAmount, receiveCurrency: cur, etaMinutes: info.etaMinutes, expiresAt: new Date(Date.now() + OFFRAMP_QUOTE_TTL_MS),
    };
  }

  async createPayout(quote: OffRampQuote, beneficiary: Beneficiary): Promise<{ providerPayoutId: string; status: PayoutEvent['status'] }> {
    if (quote.expiresAt.getTime() < Date.now()) throw new Error('Quote expired');
    const providerPayoutId = makeId('mock_payout');
    this.payouts.set(providerPayoutId, { createdAt: Date.now(), fail: /fail/i.test(beneficiary.accountName) });
    return { providerPayoutId, status: 'processing' };
  }

  /** Body: `{ "events": [{ providerEventId, providerPayoutId, status, reason? }] }` */
  async handleWebhook(rawBody: string): Promise<PayoutEvent[]> {
    const body = JSON.parse(rawBody) as { events?: PayoutEvent[] };
    return body.events ?? [];
  }

  async getStatus(providerPayoutId: string): Promise<PayoutEvent['status']> {
    const p = this.payouts.get(providerPayoutId);
    if (!p) return 'sent'; // unknown (e.g. seeded or after restart): treat as settled
    if (Date.now() - p.createdAt < this.settleMs) return 'processing';
    return p.fail ? 'failed' : 'sent';
  }
}
