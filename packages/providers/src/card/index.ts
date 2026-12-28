import { DisabledCardIssuer } from '../disabled';
import type { AuthorizationRequest, CardDetails, CardIssuer, CardLimits, IssuerCardTx, KycPayload } from '../types';
import { headerValue, hashInt, hmacHex, httpJson, luhnCheckDigit, makeId, requireEnv, safeEqualStr, sha256Hex, type EnvBag } from '../util';

/** Mastercard test-range prefix. Generated PANs look like 5555 3412 4444 xxxx and pass Luhn. */
export const MOCK_PAN_PREFIX = '555534124444';

export function mockPan(seed: string): string {
  const mid = String(hashInt(`pan:${seed}`) % 1000).padStart(3, '0');
  const partial = MOCK_PAN_PREFIX + mid;
  return partial + luhnCheckDigit(partial);
}

interface MockCard { cardId: string; cardholderId: string; pan: string; cvv: string; expMonth: number; expYear: number; frozen: boolean; limits: CardLimits | null; txs: IssuerCardTx[] }

/**
 * Paper card issuer (Mastercard only). Issues a fake test card, records simulated transactions.
 * PAN/CVV exist only in memory here and are returned on demand; Okxmoney never stores them.
 */
export class MockCardIssuer implements CardIssuer {
  readonly name = 'mock-card';
  readonly mode = 'mock' as const;
  readonly network = 'mastercard' as const;
  private cards = new Map<string, MockCard>();

  async createCardholder(userId: string, _kyc: KycPayload): Promise<{ cardholderId: string }> {
    return { cardholderId: `ch_mock_${sha256Hex(userId).slice(0, 12)}` };
  }

  async issueVirtualCard(cardholderId: string): Promise<{ cardId: string; last4: string; expMonth: number; expYear: number }> {
    const cardId = makeId('card_mock');
    const pan = mockPan(cardId);
    const now = new Date();
    const card: MockCard = {
      cardId, cardholderId, pan, cvv: String(hashInt(`cvv:${cardId}`) % 1000).padStart(3, '0'),
      expMonth: now.getUTCMonth() + 1, expYear: now.getUTCFullYear() + 3, frozen: false, limits: null, txs: [],
    };
    this.cards.set(cardId, card);
    return { cardId, last4: pan.slice(-4), expMonth: card.expMonth, expYear: card.expYear };
  }

  /** Unknown ids (e.g. seeded cards after a restart) get stable details derived from the id. */
  private card(cardId: string): MockCard {
    let c = this.cards.get(cardId);
    if (!c) {
      const now = new Date();
      c = { cardId, cardholderId: 'ch_mock_seed', pan: mockPan(cardId), cvv: String(hashInt(`cvv:${cardId}`) % 1000).padStart(3, '0'), expMonth: (hashInt(cardId) % 12) + 1, expYear: now.getUTCFullYear() + 3, frozen: false, limits: null, txs: [] };
      this.cards.set(cardId, c);
    }
    return c;
  }

  async getCardDetails(cardId: string): Promise<CardDetails> {
    const c = this.card(cardId);
    return { pan: c.pan, cvv: c.cvv, expMonth: c.expMonth, expYear: c.expYear, last4: c.pan.slice(-4) };
  }
  async freeze(cardId: string): Promise<void> { this.card(cardId).frozen = true; }
  async unfreeze(cardId: string): Promise<void> { this.card(cardId).frozen = false; }
  async setLimits(cardId: string, limits: CardLimits): Promise<void> { this.card(cardId).limits = limits; }
  async listTransactions(cardId: string): Promise<IssuerCardTx[]> { return [...this.card(cardId).txs].reverse(); }

  async provisionWallet(cardId: string, wallet: 'apple' | 'google'): Promise<{ payload: string }> {
    const c = this.card(cardId);
    const payload = { wallet, network: 'mastercard', cardId, last4: c.pan.slice(-4), paper: true, nonce: makeId('prov') };
    return { payload: Buffer.from(JSON.stringify(payload)).toString('base64') };
  }

  /** Body: `{ providerAuthId, cardId, merchant, amount: "1250000", currency, fxAmount? }` */
  async parseAuthorizationWebhook(rawBody: string): Promise<AuthorizationRequest> {
    const b = JSON.parse(rawBody) as Omit<AuthorizationRequest, 'amount'> & { amount: string | number };
    return { ...b, amount: BigInt(b.amount) };
  }

  /** Body: `{ "transactions": [{ providerTxId, merchant, amount, currency, status, createdAt }] }` */
  async handleWebhook(rawBody: string): Promise<IssuerCardTx[]> {
    const b = JSON.parse(rawBody) as { transactions?: (Omit<IssuerCardTx, 'amount' | 'createdAt'> & { amount: string | number; createdAt: string })[] };
    return (b.transactions ?? []).map((t) => ({ ...t, amount: BigInt(t.amount), createdAt: new Date(t.createdAt) }));
  }

  /**
   * Paper helper: create an authorization as if a merchant charged the card. Records the tx as
   * `declined` when frozen or above the per-transaction limit, else `authorized`. The API decides
   * on balance and settles via its own ledger.
   */
  async simulateTransaction(cardId: string, merchant: string, amount: bigint): Promise<AuthorizationRequest> {
    const c = this.card(cardId);
    const providerAuthId = makeId('auth_mock');
    const declined = c.frozen || (c.limits ? amount > c.limits.perTransaction : false);
    c.txs.push({ providerTxId: providerAuthId, merchant, amount, currency: 'USD', status: declined ? 'declined' : 'authorized', createdAt: new Date() });
    return { providerAuthId, cardId, merchant, amount, currency: 'USD' };
  }
}

/**
 * Adapter for a stablecoin card program on the Mastercard network (e.g. a BIN sponsor + program
 * manager). Generic REST shape, configured by env:
 *   CARD_ISSUER_API_URL, CARD_ISSUER_API_KEY (Bearer), CARD_ISSUER_WEBHOOK_SECRET (hex HMAC of body in `x-signature`).
 *   POST /cardholders, POST /cards {cardholderId, type:'virtual', network:'mastercard'}, GET /cards/:id/sensitive,
 *   POST /cards/:id/freeze|unfreeze, PUT /cards/:id/limits, GET /cards/:id/transactions, POST /cards/:id/provision.
 * Only Mastercard is supported; there is intentionally no Visa option.
 */
export class StablecoinCardIssuer implements CardIssuer {
  readonly name = 'stablecard';
  readonly mode = 'sandbox' as const;
  readonly network = 'mastercard' as const;
  constructor(private readonly env: EnvBag) {}

  private call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const { CARD_ISSUER_API_URL, CARD_ISSUER_API_KEY } = requireEnv(this.env, 'Card issuer', ['CARD_ISSUER_API_URL', 'CARD_ISSUER_API_KEY']);
    return httpJson<T>('Card issuer', `${CARD_ISSUER_API_URL.replace(/\/$/, '')}${path}`, { method, body, headers: { authorization: `Bearer ${CARD_ISSUER_API_KEY}` } });
  }
  private verify(rawBody: string, headers: Record<string, string | undefined>) {
    const { CARD_ISSUER_WEBHOOK_SECRET } = requireEnv(this.env, 'Card issuer', ['CARD_ISSUER_WEBHOOK_SECRET']);
    if (!safeEqualStr(hmacHex(CARD_ISSUER_WEBHOOK_SECRET, rawBody), headerValue(headers, 'x-signature') ?? '')) throw new Error('Invalid card issuer signature');
  }

  async createCardholder(userId: string, kyc: KycPayload) {
    const r = await this.call<{ id: string }>('POST', '/cardholders', { externalId: userId, firstName: kyc.firstName, lastName: kyc.lastName, dateOfBirth: kyc.dob, address: { line1: kyc.addressLine, country: kyc.country } });
    return { cardholderId: r.id };
  }
  async issueVirtualCard(cardholderId: string) {
    const r = await this.call<{ id: string; last4: string; expMonth: number; expYear: number }>('POST', '/cards', { cardholderId, type: 'virtual', network: 'mastercard', currency: 'USD' });
    return { cardId: r.id, last4: r.last4, expMonth: r.expMonth, expYear: r.expYear };
  }
  async getCardDetails(cardId: string): Promise<CardDetails> {
    const r = await this.call<{ pan: string; cvv: string; expMonth: number; expYear: number }>('GET', `/cards/${cardId}/sensitive`);
    return { ...r, last4: r.pan.slice(-4) };
  }
  async freeze(cardId: string) { await this.call('POST', `/cards/${cardId}/freeze`); }
  async unfreeze(cardId: string) { await this.call('POST', `/cards/${cardId}/unfreeze`); }
  async setLimits(cardId: string, l: CardLimits) {
    await this.call('PUT', `/cards/${cardId}/limits`, { perTransaction: l.perTransaction.toString(), daily: l.daily.toString(), monthly: l.monthly.toString(), online: l.online, inStore: l.inStore });
  }
  async listTransactions(cardId: string): Promise<IssuerCardTx[]> {
    const r = await this.call<{ data: { id: string; merchant: string; amount: string; currency: string; status: IssuerCardTx['status']; createdAt: string }[] }>('GET', `/cards/${cardId}/transactions`);
    return r.data.map((t) => ({ providerTxId: t.id, merchant: t.merchant, amount: BigInt(t.amount), currency: t.currency, status: t.status, createdAt: new Date(t.createdAt) }));
  }
  async provisionWallet(cardId: string, wallet: 'apple' | 'google') {
    const r = await this.call<{ payload: string }>('POST', `/cards/${cardId}/provision`, { wallet });
    return { payload: r.payload };
  }
  async parseAuthorizationWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<AuthorizationRequest> {
    this.verify(rawBody, headers);
    const b = JSON.parse(rawBody) as { id: string; cardId: string; merchant: { name: string }; amount: string; currency: string; localAmount?: number };
    return { providerAuthId: b.id, cardId: b.cardId, merchant: b.merchant.name, amount: BigInt(b.amount), currency: b.currency, fxAmount: b.localAmount };
  }
  async handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<IssuerCardTx[]> {
    this.verify(rawBody, headers);
    const b = JSON.parse(rawBody) as { data: { id: string; merchant: string; amount: string; currency: string; status: IssuerCardTx['status']; createdAt: string } };
    const t = b.data;
    return [{ providerTxId: t.id, merchant: t.merchant, amount: BigInt(t.amount), currency: t.currency, status: t.status, createdAt: new Date(t.createdAt) }];
  }
}

export function createCardIssuer(env: EnvBag, paper: boolean, issuer: string): CardIssuer {
  if (paper) return new MockCardIssuer();
  if (issuer === 'stablecard') return new StablecoinCardIssuer(env);
  return new DisabledCardIssuer();
}
