import { quoteCashOut } from '@okxmoney/shared';
import type { Bank, Beneficiary, Country, OffRampProvider, OffRampQuote, PayoutEvent, RequiredField } from '../types';
import { envStr, headerValue, httpJson, makeId, requireEnv, verifyTimestampedHmac, type EnvBag } from '../util';
import { MOCK_COUNTRIES, MOCK_FX, countryInfo, toCountry } from './data';
import { OFFRAMP_QUOTE_TTL_MS } from './mock';

const BRIDGE_COUNTRIES = ['US', 'GB', 'DE', 'FR', 'ES', 'MX'];
const RAIL: Record<string, { rail: string; currency: string }> = {
  US: { rail: 'ach', currency: 'usd' }, GB: { rail: 'faster_payments', currency: 'gbp' }, MX: { rail: 'spei', currency: 'mxn' },
  DE: { rail: 'sepa', currency: 'eur' }, FR: { rail: 'sepa', currency: 'eur' }, ES: { rail: 'sepa', currency: 'eur' },
};

/**
 * Bridge (bridge.xyz) payouts for US (ACH), EU (SEPA), UK, MX (SPEI).
 * Base https://api.bridge.xyz/v0 (sandbox: https://api.sandbox.bridge.xyz/v0). Header `Api-Key`, `Idempotency-Key` on POST.
 *   POST /customers/{customerId}/external_accounts  -> beneficiary bank account
 *   POST /transfers { amount, on_behalf_of, source: {payment_rail, currency:'usdc', from_address}, destination: {payment_rail, currency, external_account_id} }
 *   GET  /transfers/{id}
 * Webhook signature: `X-Webhook-Signature: t=..,v0=..`; Bridge signs with RSA. This adapter accepts
 * an HMAC variant keyed by BRIDGE_WEBHOOK_SECRET; swap in RSA verification with Bridge's public key for production.
 * Keys: BRIDGE_API_KEY, BRIDGE_CUSTOMER_ID (the Okxmoney business customer), BRIDGE_WEBHOOK_SECRET.
 */
export class BridgeOffRamp implements OffRampProvider {
  readonly name = 'bridge';
  readonly mode: 'sandbox' | 'live';
  readonly countryCodes = BRIDGE_COUNTRIES;
  constructor(private readonly env: EnvBag) {
    this.mode = envStr(env, 'BRIDGE_API_KEY')?.startsWith('sk-live') ? 'live' : 'sandbox';
  }
  private get base() { return this.mode === 'live' ? 'https://api.bridge.xyz/v0' : 'https://api.sandbox.bridge.xyz/v0'; }

  private call<T>(method: 'GET' | 'POST', path: string, body?: unknown, idem?: string): Promise<T> {
    const { BRIDGE_API_KEY } = requireEnv(this.env, 'Bridge', ['BRIDGE_API_KEY']);
    const headers: Record<string, string> = { 'Api-Key': BRIDGE_API_KEY };
    if (idem) headers['Idempotency-Key'] = idem;
    return httpJson<T>('Bridge', `${this.base}${path}`, { method, body, headers });
  }

  async listCountries(): Promise<Country[]> {
    return MOCK_COUNTRIES.filter((c) => BRIDGE_COUNTRIES.includes(c.code)).map(toCountry);
  }
  async listBanks(country: string): Promise<Bank[]> {
    // Bridge routes by account/routing details; the bank list is informational.
    return countryInfo(country)?.banks ?? [];
  }
  async getRequiredFields(country: string): Promise<RequiredField[]> {
    return countryInfo(country)?.fields ?? [];
  }

  async getQuote(amountUsdc: bigint, country: string, currency: string): Promise<OffRampQuote> {
    requireEnv(this.env, 'Bridge', ['BRIDGE_API_KEY']);
    const r = RAIL[country.toUpperCase()];
    if (!r) throw new Error(`Bridge does not pay out to ${country}`);
    const cur = (currency || r.currency).toUpperCase();
    let rate = 1;
    if (cur !== 'USD') {
      const ex = await this.call<{ midmarket_rate?: string; sell_rate?: string }>('GET', `/exchange_rates?from=usd&to=${cur.toLowerCase()}`).catch(() => null);
      rate = Number(ex?.sell_rate ?? ex?.midmarket_rate ?? MOCK_FX[cur] ?? 1);
    }
    const q = quoteCashOut(amountUsdc, rate);
    return { id: makeId('br_q'), provider: this.name, amountUsdc, feeUsdc: q.fee, fxRate: q.effectiveRate, receiveAmount: q.receiveAmount, receiveCurrency: cur, etaMinutes: countryInfo(country)?.etaMinutes ?? 1440, expiresAt: new Date(Date.now() + OFFRAMP_QUOTE_TTL_MS) };
  }

  async createPayout(quote: OffRampQuote, b: Beneficiary): Promise<{ providerPayoutId: string; status: PayoutEvent['status'] }> {
    const { BRIDGE_CUSTOMER_ID, COMPANY_WALLET_BASE } = requireEnv(this.env, 'Bridge', ['BRIDGE_CUSTOMER_ID', 'COMPANY_WALLET_BASE']);
    const r = RAIL[b.country.toUpperCase()];
    if (!r) throw new Error(`Bridge does not pay out to ${b.country}`);
    const idem = makeId('okxmoney_br');
    const account = r.rail === 'ach'
      ? { account_type: 'us', account: { routing_number: b.fields.routingNumber, account_number: b.fields.accountNumber, checking_or_savings: 'checking' } }
      : r.rail === 'sepa' ? { account_type: 'iban', iban: { account_number: b.fields.iban, country: b.country } }
      : r.rail === 'spei' ? { account_type: 'clabe', clabe: { account_number: b.fields.clabe } }
      : { account_type: 'gb', account: { sort_code: b.fields.sortCode, account_number: b.fields.accountNumber } };
    const ext = await this.call<{ id: string }>('POST', `/customers/${BRIDGE_CUSTOMER_ID}/external_accounts`, { currency: r.currency, bank_name: b.bankName, account_owner_name: b.accountName, ...account }, `${idem}_ea`);
    const net = (Number(quote.amountUsdc - quote.feeUsdc) / 1e6).toFixed(2);
    const t = await this.call<{ id: string; state: string }>('POST', '/transfers', {
      amount: net, on_behalf_of: BRIDGE_CUSTOMER_ID,
      source: { payment_rail: 'base', currency: 'usdc', from_address: COMPANY_WALLET_BASE },
      destination: { payment_rail: r.rail, currency: r.currency, external_account_id: ext.id },
    }, idem);
    return { providerPayoutId: t.id, status: BridgeOffRamp.mapState(t.state) };
  }

  async handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<PayoutEvent[]> {
    const { BRIDGE_WEBHOOK_SECRET } = requireEnv(this.env, 'Bridge', ['BRIDGE_WEBHOOK_SECRET']);
    if (!verifyTimestampedHmac(BRIDGE_WEBHOOK_SECRET, headerValue(headers, 'x-webhook-signature'), rawBody, 'v0')) throw new Error('Invalid Bridge signature');
    const evt = JSON.parse(rawBody) as { event_id: string; event_object: { id: string; state: string } };
    return [{ providerEventId: evt.event_id, providerPayoutId: evt.event_object.id, status: BridgeOffRamp.mapState(evt.event_object.state) }];
  }

  async getStatus(providerPayoutId: string): Promise<PayoutEvent['status']> {
    const t = await this.call<{ state: string }>('GET', `/transfers/${encodeURIComponent(providerPayoutId)}`);
    return BridgeOffRamp.mapState(t.state);
  }

  static mapState(s: string): PayoutEvent['status'] {
    if (s === 'payment_processed') return 'sent';
    if (['error', 'returned', 'refunded', 'canceled'].includes(s)) return 'failed';
    return 'processing';
  }
}
