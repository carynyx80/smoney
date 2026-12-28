import { quoteCashOut } from '@okxmoney/shared';
import type { Bank, Beneficiary, Country, OffRampProvider, OffRampQuote, PayoutEvent, RequiredField } from '../types';
import { envStr, headerValue, hmacBase64, httpJson, makeId, requireEnv, safeEqualStr, sha256Bytes, type EnvBag } from '../util';
import { MOCK_COUNTRIES, countryInfo, toCountry } from './data';
import { OFFRAMP_QUOTE_TTL_MS } from './mock';

const YC_COUNTRIES = ['NG', 'GH', 'KE', 'ZA'];

/**
 * Yellow Card Payments API (Africa). Base: https://api.yellowcard.io (sandbox: https://sandbox.api.yellowcard.io).
 * Auth headers: `X-YC-Timestamp` and `Authorization: YcHmacV1 {apiKey}:{signature}` where
 * signature = base64(HMAC-SHA256(secret, timestamp + path + method [+ base64(sha256(body))])).
 * Endpoints: GET /business/channels, GET /business/networks?country=, GET /business/rates,
 * POST /business/payments (create disbursement), GET /business/payments/{id}.
 * Webhook: `X-YC-Signature` = base64 HMAC-SHA256(body, YELLOWCARD_SECRET).
 */
export class YellowCardOffRamp implements OffRampProvider {
  readonly name = 'yellowcard';
  readonly mode: 'sandbox' | 'live';
  readonly countryCodes = YC_COUNTRIES;
  constructor(private readonly env: EnvBag) {
    this.mode = envStr(env, 'YELLOWCARD_ENV') === 'production' ? 'live' : 'sandbox';
  }
  private get base() { return this.mode === 'live' ? 'https://api.yellowcard.io' : 'https://sandbox.api.yellowcard.io'; }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const { YELLOWCARD_API_KEY, YELLOWCARD_SECRET } = requireEnv(this.env, 'Yellow Card', ['YELLOWCARD_API_KEY', 'YELLOWCARD_SECRET']);
    const ts = new Date().toISOString();
    const pathOnly = path.split('?')[0]!;
    let msg = ts + pathOnly + method;
    if (body !== undefined) msg += sha256Bytes(JSON.stringify(body)).toString('base64');
    const sig = hmacBase64(YELLOWCARD_SECRET, msg);
    return httpJson<T>('Yellow Card', `${this.base}${path}`, { method, body, headers: { 'X-YC-Timestamp': ts, authorization: `YcHmacV1 ${YELLOWCARD_API_KEY}:${sig}` } });
  }

  async listCountries(): Promise<Country[]> {
    return MOCK_COUNTRIES.filter((c) => YC_COUNTRIES.includes(c.code)).map(toCountry);
  }

  async listBanks(country: string): Promise<Bank[]> {
    const res = await this.call<{ networks: { id: string; name: string; channelIds: string[]; accountNumberType: string; status: string }[] }>('GET', `/business/networks?country=${encodeURIComponent(country.toUpperCase())}`);
    return res.networks.filter((n) => n.status === 'active').map((n) => ({ id: n.id, name: n.name, type: n.accountNumberType === 'phone' ? 'mobile_money' : 'bank' }));
  }

  async getRequiredFields(country: string): Promise<RequiredField[]> {
    return countryInfo(country)?.fields ?? [];
  }

  async getQuote(amountUsdc: bigint, country: string, currency: string): Promise<OffRampQuote> {
    const info = countryInfo(country);
    const cur = (currency || info?.currency || '').toUpperCase();
    const res = await this.call<{ rates: { code: string; sell: number; buy: number }[] }>('GET', `/business/rates?currency=${encodeURIComponent(cur)}`);
    const rate = res.rates.find((r) => r.code === cur);
    if (!rate) throw new Error(`Yellow Card has no rate for ${cur}`);
    const q = quoteCashOut(amountUsdc, rate.buy);
    return { id: makeId('yc_q'), provider: this.name, amountUsdc, feeUsdc: q.fee, fxRate: q.effectiveRate, receiveAmount: q.receiveAmount, receiveCurrency: cur, etaMinutes: info?.etaMinutes ?? 30, expiresAt: new Date(Date.now() + OFFRAMP_QUOTE_TTL_MS) };
  }

  async createPayout(quote: OffRampQuote, b: Beneficiary): Promise<{ providerPayoutId: string; status: PayoutEvent['status'] }> {
    const sequenceId = makeId('okxmoney_payout');
    const res = await this.call<{ id: string; status: string }>('POST', '/business/payments', {
      sequenceId,
      channelId: b.fields.channelId,
      currency: quote.receiveCurrency,
      country: b.country,
      localAmount: quote.receiveAmount,
      reason: 'other',
      sender: { name: 'Okxmoney', country: 'US' },
      destination: { accountName: b.accountName, accountNumber: b.fields.accountNumber, accountType: b.fields.accountType ?? 'bank', networkId: b.bankId },
      forceAccept: true,
    });
    return { providerPayoutId: res.id, status: res.status === 'failed' ? 'failed' : 'processing' };
  }

  async handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<PayoutEvent[]> {
    const { YELLOWCARD_SECRET } = requireEnv(this.env, 'Yellow Card', ['YELLOWCARD_SECRET']);
    if (!safeEqualStr(hmacBase64(YELLOWCARD_SECRET, rawBody), headerValue(headers, 'x-yc-signature') ?? '')) throw new Error('Invalid Yellow Card signature');
    const evt = JSON.parse(rawBody) as { id: string; sequenceId: string; status: string; event: string; errorCode?: string };
    return [{ providerEventId: `${evt.id}:${evt.status}`, providerPayoutId: evt.id, status: YellowCardOffRamp.mapStatus(evt.status), reason: evt.errorCode }];
  }

  async getStatus(providerPayoutId: string): Promise<PayoutEvent['status']> {
    const res = await this.call<{ status: string }>('GET', `/business/payments/${encodeURIComponent(providerPayoutId)}`);
    return YellowCardOffRamp.mapStatus(res.status);
  }

  static mapStatus(s: string): PayoutEvent['status'] {
    const v = s.toLowerCase();
    if (v === 'complete' || v === 'completed') return 'sent';
    if (v === 'failed' || v === 'expired' || v === 'cancelled') return 'failed';
    return 'processing';
  }
}
