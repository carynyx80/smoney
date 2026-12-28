import { quoteOnRamp, toMicro } from '@okxmoney/shared';
import type { OnRampEvent, OnRampMethod, OnRampProvider, OnRampQuote, OnRampSession } from '../types';
import { envStr, headerValue, httpJson, makeId, requireEnv, verifyTimestampedHmac, type EnvBag } from '../util';
import { QUOTE_TTL_MS, fiatFor } from './mock';

const STRIPE_COUNTRIES = new Set(['US', 'GB', 'DE', 'FR', 'ES', 'IT', 'NL', 'IE', 'PT', 'BE', 'AT', 'FI']);

/**
 * Stripe Crypto Onramp. POST /v1/crypto/onramp_sessions (form-encoded) -> { id, client_secret, redirect_url }.
 * Webhook: `Stripe-Signature: t=..,v1=..` HMAC-SHA256 of `t.body` with STRIPE_WEBHOOK_SECRET;
 * event `crypto.onramp_session_updated` with status `fulfillment_complete`.
 * Keys: STRIPE_SECRET_KEY (sk_test_... in sandbox), STRIPE_WEBHOOK_SECRET. Destination: COMPANY_WALLET_BASE.
 */
export class StripeOnRamp implements OnRampProvider {
  readonly name = 'stripe';
  readonly mode: 'sandbox' | 'live';
  constructor(private readonly env: EnvBag) {
    this.mode = envStr(env, 'STRIPE_SECRET_KEY')?.startsWith('sk_live') ? 'live' : 'sandbox';
  }

  supports(country: string, method: OnRampMethod): boolean {
    const c = country.toUpperCase();
    if (!STRIPE_COUNTRIES.has(c)) return false;
    return method !== 'bank_transfer' || c === 'US';
  }

  async getQuote(amountUsdc: bigint, currency: string, method: OnRampMethod, _country: string): Promise<OnRampQuote> {
    requireEnv(this.env, 'Stripe Onramp', ['STRIPE_SECRET_KEY']);
    // Stripe exposes GET /v1/crypto/onramp/quotes for indicative quotes; we apply its published card fee here.
    const q = quoteOnRamp(amountUsdc, method === 'bank_transfer' ? 150 : 250, method === 'bank_transfer' ? 0n : toMicro('0.30'));
    return { id: makeId('stripe_q'), provider: this.name, amountUsdc, youPayFiat: fiatFor(q.youPay, currency), fiatCurrency: currency.toUpperCase(), providerFee: q.providerFee, okxmoneySpread: q.okxmoneySpread, method, expiresAt: new Date(Date.now() + QUOTE_TTL_MS) };
  }

  async createSession(userId: string, quote: OnRampQuote): Promise<OnRampSession> {
    const { STRIPE_SECRET_KEY, COMPANY_WALLET_BASE } = requireEnv(this.env, 'Stripe Onramp', ['STRIPE_SECRET_KEY', 'COMPANY_WALLET_BASE']);
    const res = await httpJson<{ id: string; client_secret: string; redirect_url?: string }>('Stripe', 'https://api.stripe.com/v1/crypto/onramp_sessions', {
      headers: { authorization: `Bearer ${STRIPE_SECRET_KEY}`, 'idempotency-key': quote.id },
      form: {
        'wallet_addresses[base_network]': COMPANY_WALLET_BASE,
        'transaction_details[destination_currency]': 'usdc',
        'transaction_details[destination_network]': 'base',
        'transaction_details[destination_amount]': (Number(quote.amountUsdc) / 1e6).toFixed(2),
        'transaction_details[lock_wallet_address]': 'true',
        'metadata[okxmoney_user]': userId,
        'metadata[quote_id]': quote.id,
      },
    });
    return { providerOrderId: res.id, hostedUrl: res.redirect_url ?? null, widgetToken: res.client_secret };
  }

  async handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<OnRampEvent[]> {
    const { STRIPE_WEBHOOK_SECRET } = requireEnv(this.env, 'Stripe Onramp', ['STRIPE_WEBHOOK_SECRET']);
    if (!verifyTimestampedHmac(STRIPE_WEBHOOK_SECRET, headerValue(headers, 'stripe-signature'), rawBody)) throw new Error('Invalid Stripe signature');
    const evt = JSON.parse(rawBody) as { id: string; type: string; data: { object: { id: string; status: string; transaction_details?: { destination_amount?: string } } } };
    if (!evt.type.startsWith('crypto.onramp_session')) return [];
    const o = evt.data.object;
    const status: OnRampEvent['status'] = o.status === 'fulfillment_complete' ? 'completed' : o.status === 'rejected' ? 'failed' : 'pending';
    return [{ providerEventId: evt.id, providerOrderId: o.id, status, amountUsdc: toMicro(o.transaction_details?.destination_amount ?? '0') }];
  }

  async getStatus(providerOrderId: string): Promise<OnRampEvent['status']> {
    const { STRIPE_SECRET_KEY } = requireEnv(this.env, 'Stripe Onramp', ['STRIPE_SECRET_KEY']);
    const o = await httpJson<{ status: string }>('Stripe', `https://api.stripe.com/v1/crypto/onramp_sessions/${encodeURIComponent(providerOrderId)}`, { headers: { authorization: `Bearer ${STRIPE_SECRET_KEY}` } });
    return o.status === 'fulfillment_complete' ? 'completed' : o.status === 'rejected' ? 'failed' : 'pending';
  }
}
