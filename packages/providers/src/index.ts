/**
 * @okxmoney/providers: every external dependency behind an interface, with a deterministic mock
 * (forced when PAPER_MODE=true) and real/sandbox adapters selected by env.
 */
import { CHAINS, getChain, type NetworkId, type TokenId } from '@okxmoney/shared';
import { HealthTracker, instrument } from './health';
import type {
  BuybackProvider, CardIssuer, ChainWatcher, DepositAddressProvider, EmailSender, GasStation, KycProvider, OAuthProvider,
  OnRampProvider, OffRampProvider, OtpSender, ProfileResolver, ProviderHealth, PushSender, SocialNotifier, SwapProvider, TokenGateway,
} from './types';
import { envStr, type EnvBag } from './util';
import { createResolvers } from './resolvers';
import { createOAuth, type OAuthPlatform } from './oauth';
import { MockOnRamp } from './onramp/mock';
import { StripeOnRamp } from './onramp/stripe';
import { CoinbaseOnRamp } from './onramp/coinbase';
import { MoonPayOnRamp } from './onramp/moonpay';
import { TransakOnRamp } from './onramp/transak';
import { OnRampRouter } from './onramp/router';
import { MockOffRamp } from './offramp/mock';
import { YellowCardOffRamp } from './offramp/yellowcard';
import { BridgeOffRamp } from './offramp/bridge';
import { OffRampRouter, type OffRampWithCoverage } from './offramp/router';
import {
  companyWallet, createChainWatchers, EvmGasStation, hasSolanaHotWallet, HdDepositAddressProvider, isEvmAddress, isSolanaAddress, liveNetworks, liveTokens, MockDepositAddressProvider, MockGasStation, MockSwapProvider, TreasurySwapProvider,
} from './chains';
import { OAUTH_PLATFORMS } from './oauth';
import { createKyc } from './kyc';
import { createCardIssuer } from './card';
import { createOtp, MockEmailSender, MockPushSender, MockSocialNotifier } from './notify';
import { MockBuyback, MockTokenGateway, PrelaunchTokenGateway, SolanaTokenGateway, XLayerBuyback, XLayerTokenGateway } from './token';

export * from './types';
export * from './util';
export * from './health';
export * from './resolvers';
export * from './oauth';
export * from './onramp/mock';
export * from './onramp/stripe';
export * from './onramp/coinbase';
export * from './onramp/moonpay';
export * from './onramp/transak';
export * from './onramp/router';
export * from './offramp/data';
export * from './offramp/mock';
export * from './offramp/yellowcard';
export * from './offramp/bridge';
export * from './offramp/router';
export * from './chains';
export * from './kyc';
export * from './card';
export * from './notify';
export * from './token';
export * from './disabled';

export interface ProvidersEnv {
  PAPER_MODE: boolean;
  ONRAMP_PROVIDER: string;
  OFFRAMP_PROVIDER: string;
  CARD_ISSUER: string;
  KYC_PROVIDER: string;
  OTP_PROVIDER: string;
  [k: string]: unknown;
}

export interface Providers {
  /** x, tiktok, instagram, telegram, youtube, facebook, github */
  resolvers: ProfileResolver[];
  oauth: Record<OAuthPlatform, OAuthProvider>;
  onramp: OnRampRouter;
  offramp: OffRampRouter;
  chains: Record<NetworkId, ChainWatcher>;
  depositAddresses: DepositAddressProvider;
  swap: SwapProvider;
  gas: GasStation;
  kyc: KycProvider;
  card: CardIssuer;
  otp: OtpSender;
  email: EmailSender;
  push: PushSender;
  social: SocialNotifier;
  buyback: BuybackProvider;
  token: TokenGateway;
  /** Latency, error rate, last success and disabled flag for every provider (Admin > Provider health). */
  health(): ProviderHealth[];
  /** Admin switch. Disabled providers throw ProviderDisabledError and routers skip them. */
  setDisabled(name: string, disabled: boolean): void;
  /** True when every adapter is a mock. */
  readonly paperMode: boolean;
  /** What is switched on. Paper mode: everything. Mainnet: only what has a configured provider. */
  readonly features: Features;
}

export interface Features {
  /** deposit networks offered to users, home chain first */
  networks: NetworkId[];
  tokens: Partial<Record<NetworkId, TokenId[]>>;
  deposits: boolean;
  /**
   * hd: every user gets their own deposit address (needs HD_MASTER_SEED).
   * direct: everyone sends to the company wallet from a wallet they linked (no seed needed).
   */
  depositMode: 'hd' | 'direct';
  /** send USDC/USDT from the balance to an outside wallet */
  withdrawals: boolean;
  /** networks withdrawals can be sent on (each needs its hot wallet: EVM key/seed, Solana key) */
  withdrawNetworks: NetworkId[];
  onramp: boolean;
  /** bank / mobile-money cash-out */
  cashout: boolean;
  card: boolean;
  kyc: boolean;
  phone: boolean;
  buyback: boolean;
  /** platforms people can sign in / link with */
  signIn: OAuthPlatform[];
  demoLogin: boolean;
  /** public beta: username + passcode accounts with test money */
  betaLogin: boolean;
}

/** Keys each OAuth platform needs on mainnet. */
export const OAUTH_KEYS: Record<OAuthPlatform, string[]> = {
  x: ['X_CLIENT_ID', 'X_CLIENT_SECRET'],
  instagram: ['INSTAGRAM_CLIENT_ID', 'INSTAGRAM_CLIENT_SECRET'],
  tiktok: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
  facebook: ['FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET'],
  telegram: ['TELEGRAM_BOT_TOKEN'],
  youtube: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
  github: ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'],
};

export function computeFeatures(env: EnvBag, paper: boolean): Features {
  if (paper) {
    return {
      networks: CHAINS.map((c) => c.id), tokens: Object.fromEntries(CHAINS.map((c) => [c.id, c.tokens])),
      deposits: true, depositMode: 'hd', withdrawals: true, withdrawNetworks: CHAINS.map((c) => c.id), onramp: true, cashout: true, card: true, kyc: true, phone: true, buyback: true,
      // Public beta: mock sign-in would let anyone pose as any handle, so it is off unless ALLOW_DEMO_LOGIN.
      signIn: (envStr(env, 'ALLOW_DEMO_LOGIN') === 'true' ? [...OAUTH_PLATFORMS] : []) as OAuthPlatform[],
      demoLogin: envStr(env, 'ALLOW_DEMO_LOGIN') === 'true', betaLogin: true,
    };
  }
  const seed = Boolean(envStr(env, 'HD_MASTER_SEED'));
  // With a seed: per-user deposit addresses. Without: direct deposits to the company wallet of each network.
  const depositMode: 'hd' | 'direct' = seed ? 'hd' : 'direct';
  // Solana is direct-only (deposits to the company wallet from a linked wallet), so it is offered only without a seed.
  const networks = liveNetworks(env).filter((n) => (getChain(n)?.kind === 'solana' ? !seed && companyWallet(env, n) : seed || companyWallet(env, n)));
  const hotEvm = Boolean(seed || envStr(env, 'HOT_WALLET_PRIVATE_KEY'));
  const withdrawNetworks = networks.filter((n) => (getChain(n)?.kind === 'solana' ? hasSolanaHotWallet(env) : hotEvm));
  const has = (k: string) => Boolean(envStr(env, k));
  const kycProvider = String(env.KYC_PROVIDER ?? '').toLowerCase();
  return {
    networks,
    tokens: Object.fromEntries(networks.map((n) => [n, liveTokens(env, n)])),
    deposits: networks.length > 0,
    depositMode,
    withdrawals: withdrawNetworks.length > 0 && String(env.WITHDRAWALS_ENABLED ?? 'true').toLowerCase() !== 'false',
    withdrawNetworks,
    onramp: Object.values(ONRAMP_KEYS).some(has),
    cashout: Object.values(OFFRAMP_KEYS).some(has),
    card: String(env.CARD_ISSUER ?? '').toLowerCase() === 'stablecard' && has('CARD_ISSUER_API_KEY'),
    kyc: (kycProvider === 'sumsub' && has('SUMSUB_APP_TOKEN')) || (kycProvider === 'persona' && has('PERSONA_API_KEY')),
    phone: String(env.OTP_PROVIDER ?? '').toLowerCase() === 'twilio' && has('TWILIO_ACCOUNT_SID'),
    buyback: String(env.BUYBACK_ENABLED ?? '').toLowerCase() === 'true' && has('OKXMONEY_TOKEN_ADDRESS') && has('RPC_XLAYER') && has('XLAYER_BUYBACK_PRIVATE_KEY'),
    signIn: (OAUTH_PLATFORMS as readonly OAuthPlatform[]).filter((p) => OAUTH_KEYS[p].every(has)),
    demoLogin: false,
    betaLogin: false,
  };
}

const ONRAMP_FACTORIES: Record<string, (env: EnvBag) => OnRampProvider> = {
  stripe: (e) => new StripeOnRamp(e),
  coinbase: (e) => new CoinbaseOnRamp(e),
  moonpay: (e) => new MoonPayOnRamp(e),
  transak: (e) => new TransakOnRamp(e),
};
const ONRAMP_KEYS: Record<string, string> = { stripe: 'STRIPE_SECRET_KEY', coinbase: 'COINBASE_ONRAMP_API_KEY', moonpay: 'MOONPAY_API_KEY', transak: 'TRANSAK_API_KEY' };

const OFFRAMP_FACTORIES: Record<string, (env: EnvBag) => OffRampWithCoverage> = {
  yellowcard: (e) => new YellowCardOffRamp(e),
  bridge: (e) => new BridgeOffRamp(e),
};
const OFFRAMP_KEYS: Record<string, string> = { yellowcard: 'YELLOWCARD_API_KEY', bridge: 'BRIDGE_API_KEY' };

/**
 * Router order outside paper mode: the provider named in env first, then every other adapter
 * whose key is set (as fallbacks). `mock` (or an unknown name) selects the mock alone.
 */
function routed<P>(preferred: string, factories: Record<string, (env: EnvBag) => P>, keys: Record<string, string>, env: EnvBag): P[] {
  // Mainnet: only adapters whose key is set. The preferred one goes first. Never a mock.
  const pref = preferred.toLowerCase();
  const configured = Object.keys(factories).filter((n) => envStr(env, keys[n]!));
  return [...configured.filter((n) => n === pref), ...configured.filter((n) => n !== pref)].map((n) => factories[n]!(env));
}

function toBool(v: unknown, dflt: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (v === undefined || v === null || v === '') return dflt;
  return !['false', '0', 'no', 'off'].includes(String(v).toLowerCase());
}

export function createProviders(env: ProvidersEnv): Providers {
  const paper = toBool(env.PAPER_MODE, true);
  const tracker = new HealthTracker();
  const I = <T extends { name: string; mode: 'mock' | 'sandbox' | 'live' }>(p: T): T => instrument(p, tracker);

  const onrampList: OnRampProvider[] = paper ? [new MockOnRamp()] : routed(env.ONRAMP_PROVIDER ?? '', ONRAMP_FACTORIES, ONRAMP_KEYS, env);
  const offrampList: OffRampWithCoverage[] = paper ? [new MockOffRamp()] : routed(env.OFFRAMP_PROVIDER ?? '', OFFRAMP_FACTORIES, OFFRAMP_KEYS, env);

  const chains = createChainWatchers(env, paper);
  const instrumentedChains = Object.fromEntries(Object.entries(chains).map(([k, w]) => [k, I(w)])) as Record<NetworkId, ChainWatcher>;

  const oauth = createOAuth(env, paper);
  const instrumentedOAuth = Object.fromEntries(Object.entries(oauth).map(([k, p]) => [k, I(p)])) as Record<OAuthPlatform, OAuthProvider>;

  const tokenAddress = envStr(env, 'OKXMONEY_TOKEN_ADDRESS') ?? null;
  const tokenChain = envStr(env, 'OKXMONEY_TOKEN_CHAIN') ?? 'xlayer';
  const token: TokenGateway = paper ? new MockTokenGateway(tokenChain, tokenAddress)
    : tokenChain === 'xlayer' && isEvmAddress(tokenAddress ?? '') && envStr(env, 'RPC_XLAYER') ? new XLayerTokenGateway(env)
    : tokenChain === 'solana' && isSolanaAddress(tokenAddress ?? '') && envStr(env, 'RPC_SOLANA') ? new SolanaTokenGateway(env)
    : new PrelaunchTokenGateway(tokenChain, null);

  return {
    paperMode: paper,
    features: computeFeatures(env, paper),
    resolvers: createResolvers(env, paper).map(I),
    oauth: instrumentedOAuth,
    onramp: new OnRampRouter(onrampList.map(I), tracker),
    offramp: new OffRampRouter(offrampList.map(I), tracker),
    chains: instrumentedChains,
    depositAddresses: I(paper ? new MockDepositAddressProvider() : new HdDepositAddressProvider(env)),
    swap: I(paper ? new MockSwapProvider() : new TreasurySwapProvider()),
    gas: I(paper ? new MockGasStation() : new EvmGasStation(env)),
    kyc: I(createKyc(env, paper, String(env.KYC_PROVIDER ?? 'mock').toLowerCase())),
    card: I(createCardIssuer(env, paper, String(env.CARD_ISSUER ?? 'mock').toLowerCase())),
    otp: I(createOtp(env, paper, String(env.OTP_PROVIDER ?? 'mock').toLowerCase())),
    email: I(new MockEmailSender()),
    push: I(new MockPushSender()),
    social: I(new MockSocialNotifier()),
    buyback: I(paper ? new MockBuyback() : new XLayerBuyback(env)),
    token: I(token),
    health: () => tracker.all(),
    setDisabled: (name, disabled) => tracker.setDisabled(name, disabled),
  };
}
