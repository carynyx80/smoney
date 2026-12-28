import { BLOCKED_COUNTRIES, quoteOnRamp, toMicro } from '@okxmoney/shared';
import type { OnRampEvent, OnRampMethod, OnRampProvider, OnRampQuote, OnRampSession } from '../types';
import { envStr, headerValue, hmacHex, httpJson, makeId, requireEnv, safeEqualStr, type EnvBag } from '../util';
import { QUOTE_TTL_MS, fiatFor } from './mock';

const METHOD_MAP: Record<OnRampMethod, string> = { apple_pay: 'apple_pay', google_pay: 'google_pay', card: 'credit_debit_card', bank_transfer: 'sepa_bank_transfer' };

/**
 * Transak. Quote: GET https://api.transak.com/api/v1/pricing/public/quotes?partnerApiKey=..&fiatCurrency=USD&cryptoCurrency=USDC&isBuyOrSell=BUY&network=base&paymentMethod=..&cryptoAmount=..
 * Hosted widget: https://global.transak.com/?apiKey=..&cryptoCurrencyCode=USDC&network=base&walletAddress=..&partnerOrderId=..
 * Webhook: Transak sends a JWT signed with your access token; here we accept a JSON body with
 * `x-transak-signature` = hex HMAC-SHA256(body, TRANSAK_WEBHOOK_SECRET) (swap in JWT verify for production).
 */
export class TransakOnRamp implements OnRampProvider {
  readonly name = 'transak';
  readonly mode: 'sandbox' | 'live';
  constructor(private readonly env: EnvBag) {
    this.mode = envStr(env, 'TRANSAK_ENV') === 'PRODUCTION' ? 'live' : 'sandbox';
  }
  private get apiBase() { return this.mode === 'live' ? 'https://api.transak.com' : 'https://api-stg.transak.com'; }
  private get widgetBase() { return this.mode === 'live' ? 'https://global.transak.com' : 'https://global-stg.transak.com'; }

  supports(country: string, _method: OnRampMethod): boolean {
    return !(BLOCKED_COUNTRIES as readonly string[]).includes(country.toUpperCase());
  }

  async getQuote(amountUsdc: bigint, currency: string, method: OnRampMethod, _country: string): Promise<OnRampQuote> {
    const { TRANSAK_API_KEY } = requireEnv(this.env, 'Transak', ['TRANSAK_API_KEY']);
    const q = new URLSearchParams({ partnerApiKey: TRANSAK_API_KEY, fiatCurrency: currency.toUpperCase(), cryptoCurrency: 'USDC', isBuyOrSell: 'BUY', network: 'base', paymentMethod: METHOD_MAP[method], cryptoAmount: (Number(amountUsdc) / 1e6).toFixed(2) });
    const res = await httpJson<{ response: { totalFee: number; quoteId?: string } }>('Transak', `${this.apiBase}/api/v1/pricing/public/quotes?${q}`);
    const providerFee = toMicro(res.response.totalFee.toFixed(6));
    const local = quoteOnRamp(amountUsdc, 0, providerFee);
    return { id: res.response.quoteId ?? makeId('tk_q'), provider: this.name, amountUsdc, youPayFiat: fiatFor(local.youPay, currency), fiatCurrency: currency.toUpperCase(), providerFee, okxmoneySpread: local.okxmoneySpread, method, expiresAt: new Date(Date.now() + QUOTE_TTL_MS) };
  }

  async createSession(_userId: string, quote: OnRampQuote): Promise<OnRampSession> {
    const { TRANSAK_API_KEY, COMPANY_WALLET_BASE } = requireEnv(this.env, 'Transak', ['TRANSAK_API_KEY', 'COMPANY_WALLET_BASE']);
    const partnerOrderId = makeId('tk_order');
    const q = new URLSearchParams({
      apiKey: TRANSAK_API_KEY, cryptoCurrencyCode: 'USDC', network: 'base', walletAddress: COMPANY_WALLET_BASE, disableWalletAddressForm: 'true',
      cryptoAmount: (Number(quote.amountUsdc) / 1e6).toFixed(2), paymentMethod: METHOD_MAP[quote.method], partnerOrderId, productsAvailed: 'BUY',
    });
    return { providerOrderId: partnerOrderId, hostedUrl: `${this.widgetBase}/?${q}`, widgetToken: null };
  }

  async handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<OnRampEvent[]> {
    const { TRANSAK_WEBHOOK_SECRET } = requireEnv(this.env, 'Transak', ['TRANSAK_WEBHOOK_SECRET']);
    if (!safeEqualStr(hmacHex(TRANSAK_WEBHOOK_SECRET, rawBody), headerValue(headers, 'x-transak-signature') ?? '')) throw new Error('Invalid Transak signature');
    const evt = JSON.parse(rawBody) as { eventID: string; webhookData: { id: string; partnerOrderId: string; status: string; cryptoAmount?: number } };
    const d = evt.webhookData;
    const status: OnRampEvent['status'] = d.status === 'COMPLETED' ? 'completed' : ['FAILED', 'CANCELLED', 'EXPIRED'].includes(d.status) ? 'failed' : 'pending';
    return [{ providerEventId: `${d.id}:${d.status}`, providerOrderId: d.partnerOrderId, status, amountUsdc: toMicro((d.cryptoAmount ?? 0).toFixed(6)) }];
  }

  /** GET /partners/api/v2/order/{orderId} needs a partner access token (TRANSAK_ACCESS_TOKEN). */
  async getStatus(providerOrderId: string): Promise<OnRampEvent['status']> {
    const { TRANSAK_ACCESS_TOKEN } = requireEnv(this.env, 'Transak', ['TRANSAK_ACCESS_TOKEN']);
    const res = await httpJson<{ data: { status: string } }>('Transak', `${this.apiBase}/partners/api/v2/order/${encodeURIComponent(providerOrderId)}`, { headers: { 'access-token': TRANSAK_ACCESS_TOKEN } });
    const s = res.data.status;
    return s === 'COMPLETED' ? 'completed' : ['FAILED', 'CANCELLED', 'EXPIRED'].includes(s) ? 'failed' : 'pending';
  }
}
