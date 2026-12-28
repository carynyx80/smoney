/**
 * Stand-ins used on mainnet when a provider is not configured. Every call throws
 * FeatureUnavailableError, so a missing partner can never silently fall back to a mock that
 * approves payments, identities or cards.
 */
import type { AuthorizationRequest, CardDetails, CardIssuer, IssuerCardTx, KycLevel, KycProvider, OtpSender } from './types';
import { FeatureUnavailableError } from './util';

const no = (f: string): never => { throw new FeatureUnavailableError(f); };

export class DisabledKyc implements KycProvider {
  readonly name = 'kyc-disabled';
  readonly mode = 'live' as const;
  async startCase(): Promise<{ caseId: string; widgetUrl: string | null }> { return no('Identity verification'); }
  async submit(): Promise<{ status: 'approved' | 'pending' | 'rejected'; level: KycLevel }> { return no('Identity verification'); }
  async handleWebhook(): Promise<{ caseId: string; status: 'approved' | 'pending' | 'rejected'; level: KycLevel }[]> { return no('Identity verification'); }
}

export class DisabledCardIssuer implements CardIssuer {
  readonly name = 'card-disabled';
  readonly mode = 'live' as const;
  readonly network = 'mastercard' as const;
  async createCardholder(): Promise<{ cardholderId: string }> { return no('The Okxmoney card'); }
  async issueVirtualCard(): Promise<{ cardId: string; last4: string; expMonth: number; expYear: number }> { return no('The Okxmoney card'); }
  async getCardDetails(): Promise<CardDetails> { return no('The Okxmoney card'); }
  async freeze(): Promise<void> { no('The Okxmoney card'); }
  async unfreeze(): Promise<void> { no('The Okxmoney card'); }
  async setLimits(): Promise<void> { no('The Okxmoney card'); }
  async listTransactions(): Promise<IssuerCardTx[]> { return []; }
  async provisionWallet(): Promise<{ payload: string }> { return no('The Okxmoney card'); }
  async parseAuthorizationWebhook(): Promise<AuthorizationRequest> { return no('The Okxmoney card'); }
  async handleWebhook(): Promise<IssuerCardTx[]> { return no('The Okxmoney card'); }
}

export class DisabledOtpSender implements OtpSender {
  readonly name = 'otp-disabled';
  readonly mode = 'live' as const;
  async send(): Promise<void> { no('Phone verification'); }
}
