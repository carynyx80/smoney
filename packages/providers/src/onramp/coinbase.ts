import { quoteOnRamp, toMicro } from '@okxmoney/shared';
import type { OnRampEvent, OnRampMethod, OnRampProvider, OnRampQuote, OnRampSession } from '../types';
import { headerValue, hmacHex, httpJson, makeId, requireEnv, safeEqualStr, type EnvBag } from '../util';
import { QUOTE_TTL_MS, fiatFor } from './mock';

const METHOD_MAP: Record<OnRampMethod, string> = { apple_pay: 'APPLE_PAY', google_pay: 'CARD', card: 'CARD', bank_transfer: 'ACH_BANK_ACCOUNT' };

/**
 * Coinbase Onramp (CDP). Endpoints:
 *   POST https://api.developer.coinbase.com/onramp/v1/buy/quote
 *   POST https://api.developer.coinbase.com/onramp/v1/token  -> { token } (session token)
 *   Hosted: https://pay.coinbase.com/buy/select-asset?sessionToken=..&appId=..
 * CDP authenticates with a short-lived JWT signed by your CDP API key. Provide a pre-minted bearer
 * in COINBASE_ONRAMP_API_KEY (or extend `authHeader()` with a JWT signer). Keys: COINBASE_ONRAMP_APP_ID, COINBASE_ONRAMP_API_KEY.
 */
export class CoinbaseOnRamp implements OnRampProvider {
  readonly name = 'coinbase';
  readonly mode = 'sandbox' as const;
  private readonly base = 'https://api.developer.coinbase.com/onramp/v1';
  constructor(private readonly env: EnvBag) {}

  private authHeader() {
    const { COINBASE_ONRAMP_API_KEY } = requireEnv(this.env, 'Coinbase Onramp', ['COINBASE_ONRAMP_APP_ID', 'COINBASE_ONRAMP_API_KEY']);
    return { authorization: `Bearer ${COINBASE_ONRAMP_API_KEY}` };
  }

  supports(country: string, method: OnRampMethod): boolean {
    const c = country.toUpperCase();
    if (method === 'apple_pay' || method === 'bank_transfer') return c === 'US';
    return ['US', 'GB', 'CA', 'DE', 'FR', 'ES', 'IT', 'NL', 'AU', 'SG', 'BR', 'MX'].includes(c);
  }

  async getQuote(amountUsdc: bigint, currency: string, method: OnRampMethod, country: string): Promise<OnRampQuote> {
    const res = await httpJson<{ payment_total: { value: string }; coinbase_fee: { value: string }; network_fee: { value: string }; quote_id: string }>('Coinbase', `${this.base}/buy/quote`, {
      headers: this.authHeader(),
      body: { purchase_currency: 'USDC', purchase_network: 'base', payment_amount: (Number(amountUsdc) / 1e6).toFixed(2), payment_currency: currency.toUpperCase(), payment_method: METHOD_MAP[method], country: country.toUpperCase() },
    });
    const providerFee = toMicro(res.coinbase_fee.value) + toMicro(res.network_fee.value);
    const local = quoteOnRamp(amountUsdc, 0, providerFee);
    return { id: res.quote_id ?? makeId('cb_q'), provider: this.name, amountUsdc, youPayFiat: fiatFor(local.youPay, currency), fiatCurrency: currency.toUpperCase(), providerFee, okxmoneySpread: local.okxmoneySpread, method, expiresAt: new Date(Date.now() + QUOTE_TTL_MS) };
  }

  async createSession(userId: string, quote: OnRampQuote): Promise<OnRampSession> {
    const { COINBASE_ONRAMP_APP_ID, COMPANY_WALLET_BASE } = requireEnv(this.env, 'Coinbase Onramp', ['COINBASE_ONRAMP_APP_ID', 'COMPANY_WALLET_BASE']);
    const res = await httpJson<{ token: string }>('Coinbase', `${this.base}/token`, {
      headers: this.authHeader(),
      body: { addresses: [{ address: COMPANY_WALLET_BASE, blockchains: ['base'] }], assets: ['USDC'] },
    });
    const partnerUserId = `${userId}:${quote.id}`.slice(0, 49);
    const hostedUrl = `https://pay.coinbase.com/buy/select-asset?sessionToken=${encodeURIComponent(res.token)}&appId=${encodeURIComponent(COINBASE_ONRAMP_APP_ID)}&partnerUserId=${encodeURIComponent(partnerUserId)}&presetCryptoAmount=${(Number(quote.amountUsdc) / 1e6).toFixed(2)}`;
    return { providerOrderId: partnerUserId, hostedUrl, widgetToken: res.token };
  }

  /** Coinbase transaction-status webhooks; header `x-coinbase-signature` = hex HMAC of body (configure secret = API key). */
  async handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<OnRampEvent[]> {
    const { COINBASE_ONRAMP_API_KEY } = requireEnv(this.env, 'Coinbase Onramp', ['COINBASE_ONRAMP_API_KEY']);
    const sig = headerValue(headers, 'x-coinbase-signature') ?? '';
    if (!safeEqualStr(hmacHex(COINBASE_ONRAMP_API_KEY, rawBody), sig)) throw new Error('Invalid Coinbase signature');
    const evt = JSON.parse(rawBody) as { eventId: string; partnerUserRef: string; status: string; purchaseAmount?: { value: string } };
    const status: OnRampEvent['status'] = evt.status === 'ONRAMP_TRANSACTION_STATUS_SUCCESS' ? 'completed' : evt.status === 'ONRAMP_TRANSACTION_STATUS_FAILED' ? 'failed' : 'pending';
    return [{ providerEventId: evt.eventId, providerOrderId: evt.partnerUserRef, status, amountUsdc: toMicro(evt.purchaseAmount?.value ?? '0') }];
  }

  /** GET /onramp/v1/buy/user/{partnerUserRef}/transactions */
  async getStatus(providerOrderId: string): Promise<OnRampEvent['status']> {
    const res = await httpJson<{ transactions: { status: string }[] }>('Coinbase', `${this.base}/buy/user/${encodeURIComponent(providerOrderId)}/transactions`, { headers: this.authHeader() });
    const s = res.transactions?.[0]?.status;
    return s === 'ONRAMP_TRANSACTION_STATUS_SUCCESS' ? 'completed' : s === 'ONRAMP_TRANSACTION_STATUS_FAILED' ? 'failed' : 'pending';
  }
}
