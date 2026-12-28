import { BLOCKED_COUNTRIES, quoteOnRamp, toMicro } from '@okxmoney/shared';
import type { OnRampEvent, OnRampMethod, OnRampProvider, OnRampQuote, OnRampSession } from '../types';
import { envStr, headerValue, hmacBase64, httpJson, makeId, parseSigHeader, requireEnv, safeEqualStr, hmacHex, type EnvBag } from '../util';
import { QUOTE_TTL_MS, fiatFor } from './mock';

const METHOD_MAP: Record<OnRampMethod, string> = { apple_pay: 'apple_pay', google_pay: 'google_pay', card: 'credit_debit_card', bank_transfer: 'sepa_bank_transfer' };

/**
 * MoonPay. Quote: GET https://api.moonpay.com/v3/currencies/usdc_base/buy_quote?apiKey=..&quoteCurrencyAmount=..&baseCurrencyCode=usd&paymentMethod=..
 * Hosted widget: https://buy.moonpay.com?apiKey=..&currencyCode=usdc_base&walletAddress=..&externalTransactionId=..&signature=..
 * (signature = base64 HMAC-SHA256 of the query string with MOONPAY_SECRET_KEY).
 * Webhook: `Moonpay-Signature-V2: t=..,s=..` hex HMAC-SHA256 of `t.body` with MOONPAY_WEBHOOK_SECRET.
 */
export class MoonPayOnRamp implements OnRampProvider {
  readonly name = 'moonpay';
  readonly mode: 'sandbox' | 'live';
  constructor(private readonly env: EnvBag) {
    this.mode = envStr(env, 'MOONPAY_API_KEY')?.startsWith('pk_live') ? 'live' : 'sandbox';
  }
  private get widgetBase() { return this.mode === 'live' ? 'https://buy.moonpay.com' : 'https://buy-sandbox.moonpay.com'; }

  supports(country: string, _method: OnRampMethod): boolean {
    return !(BLOCKED_COUNTRIES as readonly string[]).includes(country.toUpperCase()) && country.toUpperCase() !== 'NG';
  }

  async getQuote(amountUsdc: bigint, currency: string, method: OnRampMethod, _country: string): Promise<OnRampQuote> {
    const { MOONPAY_API_KEY } = requireEnv(this.env, 'MoonPay', ['MOONPAY_API_KEY']);
    const q = new URLSearchParams({ apiKey: MOONPAY_API_KEY, quoteCurrencyAmount: (Number(amountUsdc) / 1e6).toFixed(2), baseCurrencyCode: currency.toLowerCase(), paymentMethod: METHOD_MAP[method] });
    const res = await httpJson<{ feeAmount: number; networkFeeAmount: number; totalAmount: number }>('MoonPay', `https://api.moonpay.com/v3/currencies/usdc_base/buy_quote?${q}`);
    const providerFee = toMicro((res.feeAmount + res.networkFeeAmount).toFixed(6));
    const local = quoteOnRamp(amountUsdc, 0, providerFee);
    return { id: makeId('mp_q'), provider: this.name, amountUsdc, youPayFiat: fiatFor(local.youPay, currency), fiatCurrency: currency.toUpperCase(), providerFee, okxmoneySpread: local.okxmoneySpread, method, expiresAt: new Date(Date.now() + QUOTE_TTL_MS) };
  }

  async createSession(_userId: string, quote: OnRampQuote): Promise<OnRampSession> {
    const { MOONPAY_API_KEY, MOONPAY_SECRET_KEY, COMPANY_WALLET_BASE } = requireEnv(this.env, 'MoonPay', ['MOONPAY_API_KEY', 'MOONPAY_SECRET_KEY', 'COMPANY_WALLET_BASE']);
    const externalTransactionId = makeId('mp_order');
    const query = '?' + new URLSearchParams({
      apiKey: MOONPAY_API_KEY, currencyCode: 'usdc_base', walletAddress: COMPANY_WALLET_BASE, quoteCurrencyAmount: (Number(quote.amountUsdc) / 1e6).toFixed(2),
      paymentMethod: METHOD_MAP[quote.method], externalTransactionId, lockAmount: 'true',
    }).toString();
    const signature = hmacBase64(MOONPAY_SECRET_KEY, query);
    return { providerOrderId: externalTransactionId, hostedUrl: `${this.widgetBase}${query}&signature=${encodeURIComponent(signature)}`, widgetToken: null };
  }

  async handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<OnRampEvent[]> {
    const { MOONPAY_WEBHOOK_SECRET } = requireEnv(this.env, 'MoonPay', ['MOONPAY_WEBHOOK_SECRET']);
    const parts = parseSigHeader(headerValue(headers, 'moonpay-signature-v2'));
    if (!parts.t || !parts.s || !safeEqualStr(hmacHex(MOONPAY_WEBHOOK_SECRET, `${parts.t}.${rawBody}`), parts.s)) throw new Error('Invalid MoonPay signature');
    const evt = JSON.parse(rawBody) as { type: string; data: { id: string; externalTransactionId: string; status: string; quoteCurrencyAmount?: number } };
    const status: OnRampEvent['status'] = evt.data.status === 'completed' ? 'completed' : evt.data.status === 'failed' ? 'failed' : 'pending';
    return [{ providerEventId: `${evt.data.id}:${evt.data.status}`, providerOrderId: evt.data.externalTransactionId, status, amountUsdc: toMicro((evt.data.quoteCurrencyAmount ?? 0).toFixed(6)) }];
  }

  /** GET /v1/transactions/ext/{externalTransactionId} */
  async getStatus(providerOrderId: string): Promise<OnRampEvent['status']> {
    const { MOONPAY_SECRET_KEY } = requireEnv(this.env, 'MoonPay', ['MOONPAY_SECRET_KEY']);
    const res = await httpJson<{ status: string }[]>('MoonPay', `https://api.moonpay.com/v1/transactions/ext/${encodeURIComponent(providerOrderId)}`, { headers: { authorization: `Api-Key ${MOONPAY_SECRET_KEY}` } });
    const s = res[0]?.status;
    return s === 'completed' ? 'completed' : s === 'failed' ? 'failed' : 'pending';
  }
}
