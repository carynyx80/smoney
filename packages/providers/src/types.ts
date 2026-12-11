/**
 * Every external dependency sits behind one of these interfaces.
 * Each has: a `mock` impl (default, deterministic, PAPER_MODE), a `sandbox`/real adapter file.
 * Money amounts are bigint micro-USDC unless the name says otherwise.
 */
import type { NetworkId, Platform, TokenId } from '@smoney/shared';

export interface ProviderHealth { name: string; ok: boolean; latencyMs: number; errorRate: number; lastSuccessAt: Date | null; disabled: boolean }
export interface BaseProvider { readonly name: string; readonly mode: 'mock' | 'sandbox' | 'live' }

// ---------- Social profiles ----------
export interface PublicProfile { platform: Platform; platformUserId?: string | null; handle: string; displayName: string; avatarUrl: string | null; followerCount?: number | null; verified?: boolean }
export interface ProfileResolver extends BaseProvider { platform: Platform; resolve(handle: string, signal?: AbortSignal): Promise<PublicProfile | null> }

export interface OAuthProfile { platform: Platform; platformUserId: string; handle: string; displayName: string; avatarUrl: string | null; followerCount: number | null; verified: boolean }
export interface OAuthProvider extends BaseProvider {
  platform: Platform;
  /** returns redirect URL; caller stores state + codeVerifier */
  getAuthorizeUrl(params: { state: string; codeChallenge: string; redirectUri: string }): string;
  exchangeCode(params: { code: string; codeVerifier: string; redirectUri: string }): Promise<OAuthProfile>;
}

export interface SocialNotifier extends BaseProvider { notify(params: { platform: Platform; handle: string; message: string; claimUrl: string }): Promise<{ sent: boolean }> }
export interface OtpSender extends BaseProvider { send(phone: string, code: string): Promise<void> }
export interface EmailSender extends BaseProvider { send(to: string, subject: string, text: string): Promise<void> }
export interface PushSender extends BaseProvider { send(userId: string, title: string, body: string): Promise<void> }

// ---------- On-ramp ----------
export type OnRampMethod = 'apple_pay' | 'google_pay' | 'card' | 'bank_transfer';
export interface OnRampQuote { id: string; provider: string; amountUsdc: bigint; youPayFiat: number; fiatCurrency: string; providerFee: bigint; smoneySpread: bigint; method: OnRampMethod; expiresAt: Date }
export interface OnRampSession { providerOrderId: string; hostedUrl: string | null; widgetToken: string | null }
export interface OnRampEvent { providerEventId: string; providerOrderId: string; status: 'completed' | 'failed' | 'pending'; amountUsdc: bigint }
export interface OnRampProvider extends BaseProvider {
  supports(country: string, method: OnRampMethod): boolean;
  getQuote(amountUsdc: bigint, currency: string, method: OnRampMethod, country: string): Promise<OnRampQuote>;
  createSession(userId: string, quote: OnRampQuote): Promise<OnRampSession>;
  handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<OnRampEvent[]>;
  getStatus(providerOrderId: string): Promise<OnRampEvent['status']>;
}

// ---------- Off-ramp ----------
export interface Country { code: string; name: string; currency: string; flag: string }
export interface Bank { id: string; name: string; type: 'bank' | 'mobile_money' }
export interface RequiredField { key: string; label: string; pattern?: string; placeholder?: string }
export interface OffRampQuote { id: string; provider: string; amountUsdc: bigint; feeUsdc: bigint; fxRate: number; receiveAmount: number; receiveCurrency: string; etaMinutes: number; expiresAt: Date }
export interface Beneficiary { country: string; bankId: string; bankName: string; accountName: string; fields: Record<string, string> }
export interface PayoutEvent { providerEventId: string; providerPayoutId: string; status: 'processing' | 'sent' | 'failed'; reason?: string }
export interface OffRampProvider extends BaseProvider {
  listCountries(): Promise<Country[]>;
  listBanks(country: string): Promise<Bank[]>;
  getRequiredFields(country: string): Promise<RequiredField[]>;
  getQuote(amountUsdc: bigint, country: string, currency: string): Promise<OffRampQuote>;
  createPayout(quote: OffRampQuote, beneficiary: Beneficiary): Promise<{ providerPayoutId: string; status: PayoutEvent['status'] }>;
  handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<PayoutEvent[]>;
  getStatus(providerPayoutId: string): Promise<PayoutEvent['status']>;
}

// ---------- Chains ----------
export interface DepositAddressProvider extends BaseProvider { getAddress(userIndex: number, network: NetworkId): Promise<string> }
export interface ObservedDeposit { network: NetworkId; token: TokenId; address: string; txHash: string; amount: bigint; confirmations: number; blockNumber: number; /** sender of the token transfer */ from?: string; /** position of the Transfer log in its block (one tx can hold several) */ logIndex?: number }
export interface ChainWatcher extends BaseProvider {
  network: NetworkId;
  /** poll for deposits to the given addresses since a cursor */
  poll(addresses: string[], cursor: string | null): Promise<{ deposits: ObservedDeposit[]; cursor: string }>;
  getConfirmations(txHash: string): Promise<number>;
  /** sweep balance from a user deposit address to the company wallet */
  sweep(fromAddress: string, token: TokenId, amount: bigint, opts?: { derivationIndex?: number }): Promise<{ txHash: string }>;
  getCompanyBalance(token: TokenId): Promise<bigint>;
  /** Supported-token transfers to `to` inside one transaction (for "paste your transaction" claims). */
  transfersInTx?(txHash: string, to: string): Promise<ObservedDeposit[]>;
}
export interface SwapProvider extends BaseProvider { swapUsdtToUsdc(amount: bigint, network: NetworkId): Promise<{ usdcOut: bigint; txHash: string }> }
export interface GasStation extends BaseProvider {
  /** Make sure `address` holds enough native coin to send one `token` transfer. txHash is null when no top-up was needed. */
  topUp(network: NetworkId, address: string, token?: TokenId, amount?: bigint): Promise<{ txHash: string | null }>;
}

// ---------- KYC / Card ----------
export type KycLevel = 'NONE' | 'BASIC' | 'FULL';
export interface KycPayload { firstName: string; lastName: string; dob: string; country: string; addressLine: string; idNumberLast4?: string }
export interface KycProvider extends BaseProvider {
  startCase(userId: string): Promise<{ caseId: string; widgetUrl: string | null }>;
  submit(caseId: string, payload: KycPayload): Promise<{ status: 'approved' | 'pending' | 'rejected'; level: KycLevel }>;
  handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<{ caseId: string; status: 'approved' | 'pending' | 'rejected'; level: KycLevel }[]>;
}
export interface CardDetails { pan: string; cvv: string; expMonth: number; expYear: number; last4: string }
export interface CardLimits { perTransaction: bigint; daily: bigint; monthly: bigint; online: boolean; inStore: boolean }
export interface IssuerCardTx { providerTxId: string; merchant: string; amount: bigint; currency: string; status: 'authorized' | 'declined' | 'settled' | 'reversed'; createdAt: Date }
export interface AuthorizationRequest { providerAuthId: string; cardId: string; merchant: string; amount: bigint; currency: string; fxAmount?: number }
export interface CardIssuer extends BaseProvider {
  readonly network: 'mastercard';
  createCardholder(userId: string, kyc: KycPayload): Promise<{ cardholderId: string }>;
  issueVirtualCard(cardholderId: string): Promise<{ cardId: string; last4: string; expMonth: number; expYear: number }>;
  getCardDetails(cardId: string): Promise<CardDetails>;
  freeze(cardId: string): Promise<void>;
  unfreeze(cardId: string): Promise<void>;
  setLimits(cardId: string, limits: CardLimits): Promise<void>;
  listTransactions(cardId: string): Promise<IssuerCardTx[]>;
  provisionWallet(cardId: string, wallet: 'apple' | 'google'): Promise<{ payload: string }>;
  parseAuthorizationWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<AuthorizationRequest>;
  handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<IssuerCardTx[]>;
  /** paper mode helper */
  simulateTransaction?(cardId: string, merchant: string, amount: bigint): Promise<AuthorizationRequest>;
}

// ---------- Token ----------
export interface BuybackProvider extends BaseProvider {
  /** buy $SMY with USDC on Solana */
  buy(usdc: bigint): Promise<{ tokensBought: bigint; price: number; txHash: string }>;
  /** burn on Solana (SPL Burn: removes the tokens from supply) */
  burn(tokens: bigint): Promise<{ txHash: string }>;
}
export interface TokenGateway extends BaseProvider {
  readonly chain: string;
  readonly address: string | null;
  balanceOf(address: string): Promise<bigint>;
  circulatingSupply(): Promise<bigint>;
}
